'use strict';
/**
 * Template source adapters. Each exposes:
 *   type                       'drive' | 'local'
 *   async probe()              -> { ok, detail }   (used by the admin "check source" button)
 *   async listVehicles()       -> { complete: boolean, vehicles: [{ sourceKey, name, category, files: [{ id, name, modifiedTime, size, md5 }] }] }
 *   async download(file)       -> Buffer
 *
 * Google Drive: uses the official Drive API v3 with an API key. That only works when the template folders are
 * shared as "anyone with the link". If Google refuses (403/404) we surface that as a failed sync - we never
 * scrape pages, bypass permissions or pretend a sync succeeded.
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');
const imaging = require('./imaging');

class SourceError extends Error {
  constructor(message, { code = 'source_error', status = 0 } = {}) { super(message); this.code = code; this.status = status; }
}

const isPngName = (n) => /\.png$/i.test(n);
const isGlbName = (n) => /\.glb$/i.test(n);

/** Accepts folder ids or full Drive URLs (".../folders/<id>?usp=sharing", "...?id=<id>"), separated by commas/spaces/newlines. */
function parseFolderIds(input) {
  const out = [];
  for (const part of String(input || '').split(/[\s,]+/).filter(Boolean)) {
    const m = part.match(/\/folders\/([A-Za-z0-9_-]{10,})/) || part.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
    const id = m ? m[1] : (/^[A-Za-z0-9_-]+$/.test(part) ? part : '');
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}
const FOLDER = 'application/vnd.google-apps.folder';
const SHORTCUT = 'application/vnd.google-apps.shortcut';

// ---------------------------------------------------------------- Google Drive
function driveAdapter(opts = {}) {
  const base = opts.apiBase || config.sync.driveApiBase;
  const key = opts.apiKey || config.sync.googleApiKey;
  const rootIds = parseFolderIds(opts.rootFolderId !== undefined ? opts.rootFolderId : config.sync.driveFolderId);
  const rootId = rootIds[0] || '';
  const MAX_DEPTH = 5;

  async function api(pathAndQuery, { raw = false } = {}) {
    const url = `${base}${pathAndQuery}${pathAndQuery.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}`;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 60000);
    let r;
    try { r = await fetch(url, { signal: ctl.signal }); } catch (e) { throw new SourceError(`Could not reach the Google Drive API (${e.name === 'AbortError' ? 'timeout' : 'network error'})`, { code: 'network' }); } finally { clearTimeout(timer); }
    if (!r.ok) {
      let reason = '';
      try { const j = await r.json(); reason = j && j.error && (j.error.message || (j.error.errors && j.error.errors[0] && j.error.errors[0].reason)) || ''; } catch { /* ignore */ }
      if (r.status === 403 || r.status === 404) throw new SourceError(`Google Drive refused access (HTTP ${r.status}${reason ? ': ' + reason : ''}). The folder is probably not shared as "anyone with the link", the folder id is wrong, or the API key lacks the Drive API. Use the admin import fallback instead.`, { code: 'access_denied', status: r.status });
      if (r.status === 400) throw new SourceError(`Google Drive rejected the request (HTTP 400${reason ? ': ' + reason : ''}). Check GOOGLE_API_KEY and TEMPLATE_DRIVE_FOLDER_ID.`, { code: 'bad_request', status: 400 });
      throw new SourceError(`Google Drive error HTTP ${r.status}`, { code: 'http', status: r.status });
    }
    return raw ? r : r.json();
  }

  async function listChildren(folderId) {
    const out = []; let pageToken = '';
    do {
      const q = encodeURIComponent(`'${folderId.replace(/'/g, '')}' in parents and trashed = false`);
      const fields = encodeURIComponent('nextPageToken, files(id,name,mimeType,modifiedTime,size,md5Checksum,shortcutDetails(targetId,targetMimeType))');
      const j = await api(`/files?q=${q}&fields=${fields}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
      // Official libraries often use shortcuts: treat a shortcut as the thing it points to.
      for (const f of j.files || []) {
        if (f.mimeType === SHORTCUT && f.shortcutDetails && f.shortcutDetails.targetId) out.push({ ...f, id: f.shortcutDetails.targetId, mimeType: f.shortcutDetails.targetMimeType || '' });
        else if (f.mimeType !== SHORTCUT) out.push(f);
      }
      pageToken = j.nextPageToken || '';
    } while (pageToken);
    return out;
  }

  const adapter = {
    type: 'drive',
    configured: !!(key && rootId),
    async probe() {
      if (!key || !rootId) return { ok: false, detail: 'GOOGLE_API_KEY and TEMPLATE_DRIVE_FOLDER_ID are not both set.' };
      try {
        const parts = [];
        for (const id of rootIds) {
          const meta = await api(`/files/${encodeURIComponent(id)}?fields=id,name,mimeType&supportsAllDrives=true`);
          const kids = await listChildren(id);
          parts.push(`"${meta.name}" (${kids.length} entries at top level)`);
        }
        return { ok: true, detail: `Readable via the Drive API: ${parts.join(', ')}.` };
      } catch (e) { return { ok: false, detail: e.message }; }
    },
    async listVehicles() {
      if (!key || !rootId) throw new SourceError('Drive source is not configured (GOOGLE_API_KEY / TEMPLATE_DRIVE_FOLDER_ID missing).', { code: 'not_configured' });
      const vehicles = []; const seen = new Set();
      // A folder that directly contains PNGs is a vehicle; its parent folder name is the category.
      async function walk(folderId, folderName, parentName, depth) {
        if (seen.has(folderId)) return; seen.add(folderId);
        const kids = await listChildren(folderId);
        const pngs = kids.filter((f) => f.mimeType !== FOLDER && (isPngName(f.name) || f.mimeType === 'image/png'));
        const glbs = kids.filter((f) => f.mimeType !== FOLDER && isGlbName(f.name));
        if (pngs.length) {
          vehicles.push({
            // a vehicle folder directly inside the library root has no category folder: group it under "Vehicles"
            sourceKey: folderId, name: folderName, category: depth <= 1 ? 'Vehicles' : (parentName || 'Vehicles'),
            files: pngs.map((f) => ({ id: f.id, name: f.name.match(/\.png$/i) ? f.name : f.name + '.png', modifiedTime: f.modifiedTime || null, size: f.size ? Number(f.size) : null, md5: f.md5Checksum || null })),
            models: glbs.map((f) => ({ id: f.id, name: f.name, modifiedTime: f.modifiedTime || null, size: f.size ? Number(f.size) : null, md5: f.md5Checksum || null })),
          });
        }
        if (depth >= MAX_DEPTH) return;
        for (const sub of kids.filter((f) => f.mimeType === FOLDER)) await walk(sub.id, sub.name, folderName, depth + 1);
      }
      for (const id of rootIds) {
        const rootMeta = await api(`/files/${encodeURIComponent(id)}?fields=id,name&supportsAllDrives=true`);
        await walk(id, rootMeta.name, null, 0);
      }
      return { complete: true, vehicles };
    },
    async download(file) {
      const r = await api(`/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`, { raw: true });
      const ct = String(r.headers.get('content-type') || '');
      if (ct.includes('text/html')) throw new SourceError('Drive returned a web page instead of the file (permission or virus-scan interstitial).', { code: 'access_denied' });
      const declared = Number(r.headers.get('content-length')) || file.size || 0;
      if (declared > (isGlbName(file.name || '') ? config.sync.maxModelBytes : config.sync.maxFileBytes)) throw new SourceError(`File exceeds the ${Math.round(config.sync.maxFileBytes / 1048576)}MB limit`, { code: 'too_large' });
      const limit = isGlbName(file.name || '') ? config.sync.maxModelBytes : config.sync.maxFileBytes;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > limit) throw new SourceError('File exceeds the size limit', { code: 'too_large' });
      return buf;
    },
  };
  return adapter;
}

// ---------------------------------------------------------------- Local inbox (admin fallback)
/** DATA_DIR/import-inbox/<Category>/<Vehicle>/<Section>.png  (or <Vehicle>/<Section>.png for no category) */
function localAdapter(dir = config.dirs.inbox) {
  function walk(abs, rel, depth, acc) {
    let entries = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return acc; }
    const pngs = entries.filter((e) => e.isFile() && isPngName(e.name));
    const glbs = entries.filter((e) => e.isFile() && isGlbName(e.name));
    if (pngs.length) {
      const parts = rel.split('/').filter(Boolean);
      acc.push({
        sourceKey: `local:${rel}`, name: parts[parts.length - 1] || 'Vehicle', category: parts.length > 1 ? parts[parts.length - 2] : 'Uncategorised',
        files: pngs.map((e) => {
          const st = fs.statSync(path.join(abs, e.name));
          return { id: `local:${rel}/${e.name}`, name: e.name, modifiedTime: st.mtime.toISOString(), size: st.size, md5: null, _abs: path.join(abs, e.name) };
        }),
        models: glbs.map((e) => { const st = fs.statSync(path.join(abs, e.name)); return { id: `local:${rel}/${e.name}`, name: e.name, modifiedTime: st.mtime.toISOString(), size: st.size, md5: null, _abs: path.join(abs, e.name) }; }),
      });
    }
    if (depth < 4) for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.')) walk(path.join(abs, e.name), rel ? `${rel}/${e.name}` : e.name, depth + 1, acc);
    return acc;
  }
  return {
    type: 'local', configured: true,
    async probe() {
      const v = walk(dir, '', 0, []);
      return { ok: true, detail: v.length ? `Inbox ${path.relative(config.root, dir) || dir} contains ${v.length} vehicle folder(s).` : `Inbox is empty. Place PNGs in ${path.relative(config.root, dir) || dir}/<Category>/<Vehicle>/<Section>.png` };
    },
    async listVehicles() { return { complete: true, vehicles: walk(dir, '', 0, []) }; },
    async download(file) {
      if (!file._abs || !path.resolve(file._abs).startsWith(path.resolve(dir))) throw new SourceError('Invalid local path');
      const st = fs.statSync(file._abs);
      if (st.size > (isGlbName(file.name || '') ? config.sync.maxModelBytes : config.sync.maxFileBytes)) throw new SourceError('File exceeds the size limit', { code: 'too_large' });
      return fs.readFileSync(file._abs);
    },
  };
}

function pickSource() {
  const mode = config.sync.source;
  const driveReady = !!(config.sync.googleApiKey && parseFolderIds(config.sync.driveFolderId).length);
  if (mode === 'drive' || (mode === 'auto' && driveReady)) return driveAdapter();
  return localAdapter();
}

module.exports = { parseFolderIds, driveAdapter, localAdapter, pickSource, SourceError };
