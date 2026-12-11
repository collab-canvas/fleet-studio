'use strict';
const path = require('path');
const fs = require('fs');
const config = require('./config');
const { get, all } = require('./db');
const { HttpError } = require('./router');
const store = require('./store');
const models = require('./models');
const imaging = require('./imaging');

function register(app) {
  app.get('/api/categories', (req, res) => {
    const rows = all("SELECT category, COUNT(*) count FROM vehicles WHERE status = 'active' GROUP BY category ORDER BY category");
    res.json({ categories: rows });
  });

  app.get('/api/vehicles', (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const cat = String(req.query.category || '').trim();
    let rows = all("SELECT * FROM vehicles WHERE status = 'active' ORDER BY category, name");
    if (cat) rows = rows.filter((v) => v.category === cat);
    if (q) rows = rows.filter((v) => (v.name + ' ' + v.category).toLowerCase().includes(q));
    res.json({ vehicles: rows.map((v) => store.serializeVehicle(v, { sections: true })) });
  });

  app.get('/api/vehicles/:slug', (req, res) => {
    const v = get('SELECT * FROM vehicles WHERE slug = ?', req.params.slug);
    // Disabled/removed vehicles remain readable so existing projects keep working.
    if (!v || v.status === 'pending') throw new HttpError(404, 'Vehicle not found');
    res.json({ vehicle: store.serializeVehicle(v, { sections: true, includeInactive: v.status !== 'active' }) });
  });

  app.get('/api/vehicles/:slug/preview', async (req, res) => {
    let v = get('SELECT id, preview_path FROM vehicles WHERE slug = ?', req.params.slug);
    if (!v) throw new HttpError(404, 'No preview');
    // Self-heal: the database knows the vehicle but the cached thumbnail is gone (thumbs/ cleared, restored backup).
    if (!v.preview_path || !fs.existsSync(path.join(config.dataDir, v.preview_path))) {
      await store.finalizeVehicle(v.id);
      v = get('SELECT id, preview_path FROM vehicles WHERE id = ?', v.id);
      if (!v || !v.preview_path || !fs.existsSync(path.join(config.dataDir, v.preview_path))) throw new HttpError(404, 'No preview');
    }
    res.sendFile(path.join(config.dataDir, v.preview_path), { cacheControl: 'public, max-age=3600' });
  });

  // ---- 3D models: registry (hand-written + pulled/uploaded) and the model files themselves
  app.get('/api/models/registry', (req, res) => res.json({ models: models.registry() }));
  app.get('/api/models/:file', (req, res) => {
    const m = String(req.params.file).match(/^([a-z0-9][a-z0-9._-]{0,79})\.glb$/);
    if (!m || !models.has(m[1])) throw new HttpError(404, 'Model not found');
    res.sendFile(models.fileFor(m[1]), { type: 'model/gltf-binary', cacheControl: 'public, max-age=300' });
  });

  app.get('/api/template-versions/:id', (req, res) => {
    const v = get('SELECT tv.*, t.section_key, t.section_label, t.role, t.original_filename, t.vehicle_id FROM template_versions tv JOIN vehicle_templates t ON t.id = tv.template_id WHERE tv.id = ?', Number(req.params.id));
    if (!v) throw new HttpError(404, 'Template version not found');
    res.json({
      id: v.id, templateId: v.template_id, vehicleId: v.vehicle_id, version: v.version, width: v.width, height: v.height, sectionKey: v.section_key, label: v.section_label, role: v.role,
      filename: v.original_filename, isCurrent: !!v.is_current, createdAt: v.created_at,
      bbox: v.bbox_w ? { x: v.bbox_x, y: v.bbox_y, w: v.bbox_w, h: v.bbox_h } : null,
    });
  });

  // Versions are immutable -> long cache.
  // Small preview of one template section, flattened on a dark panel. Many official templates are white or
  // light line art on a transparent background, which is invisible on a light UI; this always shows up.
  app.get('/api/template-versions/:id/thumb', async (req, res) => {
    const id = Number(req.params.id);
    const v = get('SELECT file_path FROM template_versions WHERE id = ?', id);
    if (!v) throw new HttpError(404, 'Template image not found');
    const abs = path.resolve(config.dataDir, v.file_path);
    if (!abs.startsWith(path.resolve(config.dataDir)) || !fs.existsSync(abs)) throw new HttpError(404, 'Template file missing');
    const out = path.join(config.dirs.thumbs, `tv-${id}.webp`);
    if (!fs.existsSync(out)) {
      try { await imaging.makeThumbnail(fs.readFileSync(abs), out, 360); } catch (e) { throw new HttpError(404, 'Could not render a preview'); }
    }
    res.sendFile(out, { type: 'image/webp', cacheControl: 'public, max-age=31536000, immutable' });
  });

  // Public, read-only health of the template library. Lets the UI explain an empty or broken library
  // instead of silently showing nothing. Exposes no secrets, paths or file names.
  app.get('/api/library-status', (req, res) => {
    const active = get("SELECT COUNT(*) c FROM vehicles WHERE status = 'active'").c;
    const missing = get("SELECT COUNT(*) c FROM vehicles WHERE status = 'active' AND (preview_path IS NULL OR preview_path = '')").c;
    const last = get('SELECT status, finished_at, started_at, source_type, error FROM sync_runs ORDER BY id DESC LIMIT 1');
    const drive = !!(config.sync.googleApiKey && config.sync.driveFolderId);
    let hint = null;
    if (!active) {
      if (!last) hint = 'The first template sync has not run yet. Give it a few seconds and refresh.';
      else if (last.status === 'running') hint = 'A template sync is running right now. Refresh in a moment.';
      else if (last.status === 'failed') hint = 'The last template sync failed. An administrator can see the reason under Admin, Template sync.';
      else if (!drive && config.sync.source !== 'local') hint = 'Google Drive is not connected (no API key), and the local import inbox is empty.';
      else hint = 'The last sync finished but found no vehicle folders containing PNG templates.';
    }
    res.json({ vehicles: active, withoutPreview: missing, source: last ? last.source_type : null, lastStatus: last ? last.status : null, lastFinishedAt: last ? last.finished_at : null, hint });
  });

  app.get('/api/template-versions/:id/image', (req, res) => {
    const v = get('SELECT file_path, sha256 FROM template_versions WHERE id = ?', Number(req.params.id));
    if (!v) throw new HttpError(404, 'Template image not found');
    const abs = path.resolve(config.dataDir, v.file_path);
    if (!abs.startsWith(path.resolve(config.dataDir)) || !fs.existsSync(abs)) throw new HttpError(404, 'Template file missing');
    res.sendFile(abs, { type: 'image/png', cacheControl: 'public, max-age=31536000, immutable' });
  });
}

module.exports = { register };
