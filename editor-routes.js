'use strict';
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { get, all, run, insert } = require('./db');
const { body, HttpError } = require('./router');
const { rateLimit, token } = require('./security');
const { requireAuth } = require('./sessions');
const imaging = require('./imaging');
const { sanitizeSvg } = require('./svg');
const { createZip } = require('./zip');
const assist = require('./assist');

const J = body.json(config.limits.jsonBytes);
const RAW = body.raw(config.limits.uploadBytes);
const RAWFONT = body.raw(config.limits.fontBytes);
const EXPORT_BODY = body.json(config.limits.exportBytes);
const uploadLimiter = rateLimit('upload', { windowMs: 60000, max: 60 });
const exportLimiter = rateLimit('export', { windowMs: 60000, max: 20 });

const looksSvg = (b) => /^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(b.slice(0, 2048).toString('utf8'));
const cleanName = (n, fallback = 'upload') => String(n || fallback).replace(/[^\w .()-]/g, '').trim().slice(0, 80) || fallback;
const uploadsLimit = (u) => (u.is_guest ? 100 : 1000);

function saveUpload(userId, { kind, mime, buffer, name, width, height, ext }) {
  const count = get('SELECT COUNT(*) c FROM uploads WHERE owner_id = ?', userId).c;
  const id = token(18);
  const rel = path.join('uploads', `${id}.${ext}`);
  fs.writeFileSync(path.join(config.dataDir, rel), buffer);
  insert('INSERT INTO uploads(id, owner_id, kind, mime, size_bytes, path, original_name, width, height) VALUES (?,?,?,?,?,?,?,?,?)', id, userId, kind, mime, buffer.length, rel, name, width || null, height || null);
  return { id, url: `/api/uploads/${id}`, kind, width, height, name, count: count + 1 };
}

async function processImageUpload(userId, buffer, name) {
  if (looksSvg(buffer)) {
    const svg = sanitizeSvg(buffer);
    let meta;
    try { meta = await imaging.pipeline(Buffer.from(svg)).metadata(); } catch { throw new HttpError(400, 'That SVG could not be rendered'); }
    return saveUpload(userId, { kind: 'svg', mime: 'image/svg+xml', buffer: Buffer.from(svg), name, width: meta.width, height: meta.height, ext: 'svg' });
  }
  const info = await imaging.inspect(buffer, { allow: ['png', 'jpeg', 'webp'] });
  // PNG/JPEG are re-encoded: strips metadata and anything appended after the image data.
  const clean = info.kind === 'jpeg' ? await imaging.pipeline(buffer).rotate().jpeg({ quality: 95, mozjpeg: true }).toBuffer() : await imaging.pipeline(buffer).rotate().png({ compressionLevel: 8 }).toBuffer();
  return saveUpload(userId, { kind: 'image', mime: info.kind === 'jpeg' ? 'image/jpeg' : 'image/png', buffer: clean, name, width: info.width, height: info.height, ext: info.kind === 'jpeg' ? 'jpg' : 'png' });
}

function ownUpload(req, id) {
  const u = get('SELECT * FROM uploads WHERE id = ? AND owner_id = ?', String(id || ''), req.user.id);
  if (!u) throw new HttpError(404, 'Upload not found');
  return u;
}
const readUpload = (u) => fs.readFileSync(path.join(config.dataDir, u.path));

const FONT_MAGIC = [['ttf', Buffer.from([0, 1, 0, 0])], ['ttf', Buffer.from('true')], ['otf', Buffer.from('OTTO')], ['woff', Buffer.from('wOFF')], ['woff2', Buffer.from('wOF2')]];
const FONT_MIME = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' };

function register(app) {
  // ---------------------------------------------------------------- uploads
  app.post('/api/uploads', requireAuth, uploadLimiter, RAW, async (req, res) => {
    if (!req.rawBody || !req.rawBody.length) throw new HttpError(400, 'No file received');
    if (get('SELECT COUNT(*) c FROM uploads WHERE owner_id = ?', req.user.id).c >= uploadsLimit(req.user)) throw new HttpError(400, 'Upload limit reached. Delete some uploads first.');
    res.status(201).json({ upload: await processImageUpload(req.user.id, req.rawBody, cleanName(req.query.name)) });
  });

  app.get('/api/uploads', requireAuth, (req, res) => {
    const rows = all("SELECT id, kind, width, height, original_name, created_at FROM uploads WHERE owner_id = ? AND kind IN ('image','svg') ORDER BY created_at DESC LIMIT 200", req.user.id);
    res.json({ uploads: rows.map((r) => ({ id: r.id, url: `/api/uploads/${r.id}`, kind: r.kind, width: r.width, height: r.height, name: r.original_name, createdAt: r.created_at })) });
  });

  // Ids are 144-bit random tokens, so URLs are unguessable; files are immutable.
  app.get('/api/uploads/:id', (req, res) => {
    const u = get("SELECT * FROM uploads WHERE id = ? AND kind IN ('image','svg')", req.params.id);
    if (!u) throw new HttpError(404, 'Not found');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.sendFile(path.join(config.dataDir, u.path), { type: u.mime, cacheControl: 'public, max-age=31536000, immutable' });
  });

  app.delete('/api/uploads/:id', requireAuth, (req, res) => {
    const u = ownUpload(req, req.params.id);
    run('DELETE FROM uploads WHERE id = ?', u.id);
    fs.rm(path.join(config.dataDir, u.path), () => {});
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- fonts
  app.post('/api/fonts', requireAuth, uploadLimiter, RAWFONT, (req, res) => {
    const buf = req.rawBody;
    if (!buf || buf.length < 64) throw new HttpError(400, 'No font received');
    const match = FONT_MAGIC.find(([, m]) => buf.slice(0, 4).equals(m));
    if (!match) throw new HttpError(400, 'Unsupported font file. Use TTF, OTF, WOFF or WOFF2.');
    const family = String(req.query.family || '').replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 40);
    if (!family) throw new HttpError(400, 'Give the font a name (letters, numbers, spaces)');
    if (get("SELECT COUNT(*) c FROM uploads WHERE owner_id = ? AND kind = 'font'", req.user.id).c >= 30) throw new HttpError(400, 'Font limit reached (30)');
    const ext = match[0];
    const out = saveUpload(req.user.id, { kind: 'font', mime: FONT_MIME[ext], buffer: buf, name: family, ext });
    res.status(201).json({ font: { id: out.id, family, url: `/api/fonts/file/${out.id}`, format: ext } });
  });
  app.get('/api/fonts', requireAuth, (req, res) => {
    const rows = all("SELECT id, original_name, mime FROM uploads WHERE owner_id = ? AND kind = 'font' ORDER BY created_at", req.user.id);
    res.json({ fonts: rows.map((r) => ({ id: r.id, family: r.original_name, url: `/api/fonts/file/${r.id}`, format: Object.keys(FONT_MIME).find((k) => FONT_MIME[k] === r.mime) })) });
  });
  app.get('/api/fonts/file/:id', (req, res) => {
    const u = get("SELECT * FROM uploads WHERE id = ? AND kind = 'font'", req.params.id);
    if (!u) throw new HttpError(404, 'Not found');
    res.sendFile(path.join(config.dataDir, u.path), { type: u.mime, cacheControl: 'public, max-age=31536000, immutable' });
  });
  app.delete('/api/fonts/:id', requireAuth, (req, res) => {
    const u = get("SELECT * FROM uploads WHERE id = ? AND owner_id = ? AND kind = 'font'", req.params.id, req.user.id);
    if (!u) throw new HttpError(404, 'Not found');
    run('DELETE FROM uploads WHERE id = ?', u.id); fs.rm(path.join(config.dataDir, u.path), () => {});
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- formatting helpers (server side image ops)
  app.post('/api/format/analyze', requireAuth, J, async (req, res) => {
    const u = ownUpload(req, req.body.uploadId);
    if (u.kind === 'svg') return res.json({ analysis: { kind: 'svg', width: u.width, height: u.height, hasAlpha: true, trim: { x: 0, y: 0, w: u.width, h: u.height } } });
    const a = await imaging.analyzeUpload(readUpload(u));
    res.json({ analysis: { kind: a.kind, width: a.width, height: a.height, hasAlpha: a.hasAlpha, trim: a.trim } });
  });

  app.post('/api/format/trim', requireAuth, uploadLimiter, J, async (req, res) => {
    const u = ownUpload(req, req.body.uploadId);
    if (u.kind !== 'image') throw new HttpError(400, 'Only raster images can be trimmed');
    const t = await imaging.trimTransparent(readUpload(u));
    res.status(201).json({ upload: saveUpload(req.user.id, { kind: 'image', mime: 'image/png', buffer: t.buffer, name: `${u.original_name || 'image'} (trimmed)`.slice(0, 80), width: t.width, height: t.height, ext: 'png' }) });
  });

  app.post('/api/format/mirror', requireAuth, uploadLimiter, J, async (req, res) => {
    const u = ownUpload(req, req.body.uploadId);
    if (u.kind !== 'image') throw new HttpError(400, 'Only raster images can be mirrored on the server - SVG/objects are mirrored in the editor');
    const buf = await imaging.mirrorHorizontal(readUpload(u));
    res.status(201).json({ upload: saveUpload(req.user.id, { kind: 'image', mime: 'image/png', buffer: buf, name: `${u.original_name || 'image'} (mirrored)`.slice(0, 80), width: u.width, height: u.height, ext: 'png' }) });
  });

  app.post('/api/format/split', requireAuth, uploadLimiter, J, async (req, res) => {
    const u = ownUpload(req, req.body.uploadId);
    const cols = Math.max(1, Math.min(8, Number(req.body.cols) || 1)); const rows = Math.max(1, Math.min(8, Number(req.body.rows) || 1));
    if (cols * rows < 2) throw new HttpError(400, 'Choose at least 2 pieces');
    if (u.kind !== 'image') throw new HttpError(400, 'Only raster images can be split');
    const tiles = await imaging.splitGrid(readUpload(u), cols, rows);
    const outs = [];
    for (let i = 0; i < tiles.length; i++) {
      const info = await imaging.inspect(tiles[i], { allow: ['png'] });
      outs.push(saveUpload(req.user.id, { kind: 'image', mime: 'image/png', buffer: tiles[i], name: `${u.original_name || 'image'} part ${i + 1}`.slice(0, 80), width: info.width, height: info.height, ext: 'png' }));
    }
    res.status(201).json({ uploads: outs, cols, rows });
  });

  app.post('/api/assist', requireAuth, rateLimit('assist', { windowMs: 60000, max: 30 }), J, (req, res) => {
    const prompt = String(req.body.prompt || '').trim();
    if (prompt.length < 4) throw new HttpError(400, 'Describe the livery you want (a few words at least)');
    res.json(assist.generate(prompt));
  });

  // ---------------------------------------------------------------- export
  /**
   * The browser renders each section at the template's exact pixel size (design layers only, transparent background).
   * The server validates every PNG by content, enforces the exact template dimensions, keeps transparency,
   * names each file exactly like the official template file, and packages them into a ZIP.
   */
  app.post('/api/export/package', requireAuth, exportLimiter, EXPORT_BODY, async (req, res) => {
    const b = req.body;
    const p = get('SELECT * FROM projects WHERE public_id = ?', String(b.projectId || ''));
    if (!p || p.owner_id !== req.user.id) throw new HttpError(404, 'Project not found');
    const data = JSON.parse(p.data);
    if (!Array.isArray(b.sections) || !b.sections.length) throw new HttpError(400, 'Nothing to export');
    if (b.sections.length > 60) throw new HttpError(400, 'Too many sections');
    const files = []; const report = []; const usedNames = new Set();
    for (const item of b.sections) {
      const sec = data.sections[item.key];
      if (!sec) throw new HttpError(400, `Unknown section "${item.key}"`);
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(item.png || ''));
      if (!m) throw new HttpError(400, `Section "${sec.label}" was not a PNG`);
      const norm = await imaging.normaliseExport(Buffer.from(m[1], 'base64'), sec.width, sec.height);
      let name = path.basename(String(sec.filename || `${sec.label}.png`));
      if (!/\.png$/i.test(name)) name += '.png';
      let n = 2; const base = name.replace(/\.png$/i, '');
      while (usedNames.has(name.toLowerCase())) name = `${base} (${n++}).png`;
      usedNames.add(name.toLowerCase());
      files.push({ name, data: norm.buffer, key: item.key });
      report.push({ key: item.key, filename: name, width: sec.width, height: sec.height, resized: norm.resized, bytes: norm.buffer.length });
    }
    if (b.format === 'png') {
      const key = b.only || files[0].key;
      const f = files.find((x) => x.key === key) || files[0];
      res.setHeader('Content-Disposition', `attachment; filename="${f.name.replace(/[^\w.() -]/g, '_')}"`);
      return res.send(f.data, 'image/png');
    }
    const zipName = `${cleanName(p.name, 'livery').replace(/\s+/g, '_')}.zip`;
    const zip = createZip(files.map((f) => ({ name: f.name, data: f.data })));
    res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);
    res.setHeader('X-Export-Report', Buffer.from(JSON.stringify(report)).toString('base64'));
    res.setHeader('Access-Control-Expose-Headers', 'X-Export-Report, Content-Disposition');
    res.send(zip, 'application/zip');
  });
}

module.exports = { register, processImageUpload };
