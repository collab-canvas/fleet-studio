'use strict';
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { get, all, run, insert, tx, now } = require('./db');
const { body, HttpError } = require('./router');
const { publicId } = require('./security');
const { requireAuth } = require('./sessions');
const store = require('./store');
const imaging = require('./imaging');

const J = body.json(config.limits.projectBytes);
const MAX_OBJECTS = 3000;

function emptyProjectData(vehicle) {
  const sections = {};
  const list = store.vehicleSections(vehicle.id);
  for (const s of list) {
    sections[s.key] = { templateId: s.templateId, versionId: s.versionId, version: s.version, label: s.label, role: s.role, filename: s.filename, width: s.width, height: s.height, bbox: s.bbox, canvas: { version: '5.3.0', objects: [] } };
  }
  return { schema: 1, vehicle: { id: vehicle.id, slug: vehicle.slug, name: vehicle.name, category: vehicle.category }, sectionOrder: list.map((s) => s.key), activeSection: list[0] ? list[0].key : null, sections, settings: { guideMode: 'overlay', guideOpacity: 0.6, baseColor: null } };
}

/** Validate + normalise client supplied project JSON. Never trusts section dimensions - they come from the template version row. */
function sanitizeProjectData(input, vehicleId) {
  if (!input || typeof input !== 'object' || input.schema !== 1 || typeof input.sections !== 'object') throw new HttpError(400, 'Invalid project data');
  const out = { schema: 1, vehicle: input.vehicle, sectionOrder: [], activeSection: null, sections: {}, settings: typeof input.settings === 'object' && input.settings ? input.settings : {} };
  let total = 0;
  for (const [key, s] of Object.entries(input.sections)) {
    if (!/^[\w-]{1,80}$/.test(key)) throw new HttpError(400, 'Invalid section key');
    const tv = get('SELECT tv.*, t.vehicle_id, t.section_label, t.role, t.original_filename FROM template_versions tv JOIN vehicle_templates t ON t.id = tv.template_id WHERE tv.id = ?', Number(s.versionId));
    if (!tv || (vehicleId && tv.vehicle_id !== vehicleId)) throw new HttpError(400, `Section "${key}" references an unknown template version`);
    const objects = s.canvas && Array.isArray(s.canvas.objects) ? s.canvas.objects : [];
    total += objects.length;
    if (total > MAX_OBJECTS) throw new HttpError(400, 'Too many objects in one project');
    out.sections[key] = {
      templateId: tv.template_id, versionId: tv.id, version: tv.version, label: tv.section_label, role: tv.role, filename: tv.original_filename,
      width: tv.width, height: tv.height, bbox: tv.bbox_w ? { x: tv.bbox_x, y: tv.bbox_y, w: tv.bbox_w, h: tv.bbox_h } : { x: 0, y: 0, w: tv.width, h: tv.height },
      canvas: { version: (s.canvas && s.canvas.version) || '5.3.0', objects },
    };
  }
  out.sectionOrder = (Array.isArray(input.sectionOrder) ? input.sectionOrder : Object.keys(out.sections)).filter((k) => out.sections[k]);
  for (const k of Object.keys(out.sections)) if (!out.sectionOrder.includes(k)) out.sectionOrder.push(k);
  out.activeSection = out.sections[input.activeSection] ? input.activeSection : out.sectionOrder[0] || null;
  return out;
}

function syncElements(projectId, data) {
  run('DELETE FROM project_elements WHERE project_id = ?', projectId);
  for (const [key, s] of Object.entries(data.sections)) {
    (s.canvas.objects || []).forEach((o, i) => {
      insert('INSERT INTO project_elements(project_id, section_key, z_index, type, props) VALUES (?,?,?,?,?)', projectId, key, i, String(o.type || 'object').slice(0, 30), JSON.stringify(o));
    });
  }
}

function templateStatus(data) {
  const out = [];
  for (const [key, s] of Object.entries(data.sections)) {
    const row = get('SELECT t.status, t.current_version_id, t.vehicle_id, v.status vstatus FROM vehicle_templates t JOIN vehicles v ON v.id = t.vehicle_id WHERE t.id = ?', s.templateId);
    out.push({ key, usedVersionId: s.versionId, currentVersionId: row ? row.current_version_id : null, outdated: !!row && row.current_version_id !== s.versionId, removed: !row || row.status === 'removed' || row.vstatus === 'removed' });
  }
  return out;
}

async function saveThumb(projectId, dataUrl) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 6 * 1024 * 1024) return null;
  await imaging.inspect(buf, { allow: ['png'] });
  const rel = path.join('thumbs', `project-${projectId}.webp`);
  await imaging.pipeline(buf).resize({ width: 640, withoutEnlargement: true }).flatten({ background: '#1b2430' }).webp({ quality: 80 }).toFile(path.join(config.dataDir, rel));
  return rel;
}

function serialize(p, { withData = false, userId = null } = {}) {
  const v = p.vehicle_id ? get('SELECT slug, name, category, status FROM vehicles WHERE id = ?', p.vehicle_id) : null;
  const out = {
    id: p.public_id, name: p.name, visibility: p.visibility, rev: p.rev, createdAt: p.created_at, updatedAt: p.updated_at,
    vehicle: v ? { slug: v.slug, name: v.name, category: v.category, status: v.status } : null,
    thumbnailUrl: p.thumbnail_path ? `/api/projects/${p.public_id}/thumb?r=${p.rev}` : null,
    remixOf: p.remix_of ? true : false, isOwner: userId === p.owner_id,
  };
  if (withData) {
    out.data = JSON.parse(p.data);
    out.templateStatus = templateStatus(out.data);
  } else {
    const d = JSON.parse(p.data);
    out.sectionCount = Object.keys(d.sections || {}).length;
    out.outdatedCount = templateStatus(d).filter((s) => s.outdated).length;
  }
  return out;
}

function ownProject(req) {
  const p = get('SELECT * FROM projects WHERE public_id = ?', req.params.pid);
  if (!p) throw new HttpError(404, 'Project not found');
  if (p.owner_id !== req.user.id) throw new HttpError(403, 'That project belongs to someone else');
  return p;
}

function register(app) {
  app.get('/api/projects', requireAuth, (req, res) => {
    const rows = all('SELECT * FROM projects WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 500', req.user.id);
    res.json({ projects: rows.map((p) => serialize(p, { userId: req.user.id })) });
  });

  app.post('/api/projects', requireAuth, J, async (req, res) => {
    const b = req.body;
    const limit = req.user.is_guest ? 20 : 200;
    if (get('SELECT COUNT(*) c FROM projects WHERE owner_id = ?', req.user.id).c >= limit) throw new HttpError(400, `Project limit reached (${limit}). Delete some projects first.`);
    const v = get("SELECT * FROM vehicles WHERE slug = ? AND status = 'active'", String(b.vehicleSlug || ''));
    if (!v) throw new HttpError(400, 'Choose a vehicle that is available');
    const name = String(b.name || `${v.name} livery`).trim().slice(0, 80) || 'Untitled livery';
    const data = emptyProjectData(v);
    if (!data.sectionOrder.length) throw new HttpError(400, 'That vehicle has no templates yet');
    const pid = publicId();
    const id = insert('INSERT INTO projects(public_id, owner_id, name, vehicle_id, data) VALUES (?,?,?,?,?)', pid, req.user.id, name, v.id, JSON.stringify(data));
    res.status(201).json({ project: serialize(get('SELECT * FROM projects WHERE id = ?', id), { withData: true, userId: req.user.id }) });
  });

  app.get('/api/projects/:pid', (req, res) => {
    const p = get('SELECT * FROM projects WHERE public_id = ?', req.params.pid);
    if (!p) throw new HttpError(404, 'Project not found');
    const owner = req.user && req.user.id === p.owner_id;
    if (!owner && p.visibility === 'private') throw new HttpError(404, 'Project not found');
    res.json({ project: serialize(p, { withData: true, userId: req.user && req.user.id }) });
  });

  app.get('/api/projects/:pid/thumb', (req, res) => {
    const p = get('SELECT thumbnail_path, owner_id, visibility FROM projects WHERE public_id = ?', req.params.pid);
    if (!p || !p.thumbnail_path || (p.visibility === 'private' && !(req.user && req.user.id === p.owner_id))) throw new HttpError(404, 'No thumbnail');
    res.sendFile(path.join(config.dataDir, p.thumbnail_path), { cacheControl: 'private, max-age=60' });
  });

  /**
   * Autosave / save. Optimistic concurrency: the client sends the revision it last saw.
   * A stale revision (e.g. another tab saved) is rejected with 409 and the current revision so no work is silently overwritten.
   */
  app.put('/api/projects/:pid', requireAuth, J, async (req, res) => {
    const p = ownProject(req); const b = req.body;
    if (b.rev !== undefined && Number(b.rev) !== p.rev) throw new HttpError(409, 'This project was changed in another tab or device.', { currentRev: p.rev });
    const sets = []; const args = [];
    let data = null;
    if (b.data !== undefined) { data = sanitizeProjectData(b.data, p.vehicle_id); sets.push('data = ?'); args.push(JSON.stringify(data)); }
    if (b.name !== undefined) { const n = String(b.name).trim().slice(0, 80); if (!n) throw new HttpError(400, 'Name cannot be empty'); sets.push('name = ?'); args.push(n); }
    if (b.visibility !== undefined) {
      if (!['private', 'unlisted', 'public'].includes(b.visibility)) throw new HttpError(400, 'Invalid visibility');
      if (b.visibility !== 'private' && req.user.is_guest) throw new HttpError(403, 'Sign in with Discord or Roblox to share projects.');
      sets.push('visibility = ?'); args.push(b.visibility);
    }
    if (b.thumbnail) { const rel = await saveThumb(p.id, b.thumbnail).catch(() => null); if (rel) { sets.push('thumbnail_path = ?'); args.push(rel); } }
    if (!sets.length) return res.json({ rev: p.rev, updatedAt: p.updated_at });
    sets.push('rev = rev + 1', 'updated_at = ?'); args.push(now(), p.id);
    tx(() => { run(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`, ...args); if (data) syncElements(p.id, data); });
    const fresh = get('SELECT rev, updated_at FROM projects WHERE id = ?', p.id);
    res.json({ rev: fresh.rev, updatedAt: fresh.updated_at });
  });

  app.post('/api/projects/:pid/duplicate', requireAuth, (req, res) => {
    const src = get('SELECT * FROM projects WHERE public_id = ?', req.params.pid);
    if (!src || (src.owner_id !== req.user.id && src.visibility === 'private')) throw new HttpError(404, 'Project not found');
    const limit = req.user.is_guest ? 20 : 200;
    if (get('SELECT COUNT(*) c FROM projects WHERE owner_id = ?', req.user.id).c >= limit) throw new HttpError(400, `Project limit reached (${limit}).`);
    const pid = publicId();
    const id = insert('INSERT INTO projects(public_id, owner_id, name, vehicle_id, data) VALUES (?,?,?,?,?)', pid, req.user.id, `${src.name} (copy)`.slice(0, 80), src.vehicle_id, src.data);
    syncElements(id, JSON.parse(src.data));
    res.status(201).json({ project: serialize(get('SELECT * FROM projects WHERE id = ?', id), { userId: req.user.id }) });
  });

  app.delete('/api/projects/:pid', requireAuth, (req, res) => {
    const p = ownProject(req);
    run('DELETE FROM projects WHERE id = ?', p.id);
    if (p.thumbnail_path) fs.rm(path.join(config.dataDir, p.thumbnail_path), () => {});
    res.json({ ok: true });
  });

  /**
   * Move a project's sections to the newest template versions. A backup copy of the project is made first so nothing is lost.
   * Artwork is scaled by the size ratio when a template changed dimensions (approximate - the editor shows the result for review).
   */
  app.post('/api/projects/:pid/update-templates', requireAuth, (req, res) => {
    const p = ownProject(req);
    const data = JSON.parse(p.data);
    const backupPid = publicId();
    insert('INSERT INTO projects(public_id, owner_id, name, vehicle_id, data) VALUES (?,?,?,?,?)', backupPid, req.user.id, `${p.name} (before template update)`.slice(0, 80), p.vehicle_id, p.data);
    let changed = 0;
    for (const s of Object.values(data.sections)) {
      const t = get('SELECT current_version_id FROM vehicle_templates WHERE id = ?', s.templateId);
      if (!t || !t.current_version_id || t.current_version_id === s.versionId) continue;
      const tv = get('SELECT * FROM template_versions WHERE id = ?', t.current_version_id);
      const sx = tv.width / s.width; const sy = tv.height / s.height;
      if (Math.abs(sx - 1) > 0.001 || Math.abs(sy - 1) > 0.001) {
        for (const o of s.canvas.objects) {
          if (typeof o.left === 'number') o.left *= sx;
          if (typeof o.top === 'number') o.top *= sy;
          if (typeof o.scaleX === 'number') o.scaleX *= sx;
          if (typeof o.scaleY === 'number') o.scaleY *= sy;
        }
      }
      Object.assign(s, { versionId: tv.id, version: tv.version, width: tv.width, height: tv.height, bbox: tv.bbox_w ? { x: tv.bbox_x, y: tv.bbox_y, w: tv.bbox_w, h: tv.bbox_h } : { x: 0, y: 0, w: tv.width, h: tv.height } });
      changed++;
    }
    tx(() => { run('UPDATE projects SET data = ?, rev = rev + 1, updated_at = ? WHERE id = ?', JSON.stringify(data), now(), p.id); syncElements(p.id, data); });
    res.json({ updatedSections: changed, backupProjectId: backupPid, project: serialize(get('SELECT * FROM projects WHERE id = ?', p.id), { withData: true, userId: req.user.id }) });
  });
}

module.exports = { register, emptyProjectData, sanitizeProjectData, syncElements, serialize, templateStatus };
