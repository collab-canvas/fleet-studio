'use strict';
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { db, get, all, run, now } = require('./db');
const { body, HttpError } = require('./router');
const { rateLimit } = require('./security');
const { requirePermission, ALL_PERMS } = require('./sessions');
const { sources } = { sources: require('./sources') };
const store = require('./store');
const imaging = require('./imaging');
const { parseSection } = require('./sections');

const J = body.json(config.limits.jsonBytes);
const RAW = body.raw(60 * 1024 * 1024);
const RAW_MODEL = body.raw(config.sync.maxModelBytes);
const models = require('./models');
const startedAt = Date.now();

function dirSize(dir) {
  let total = 0;
  const walk = (d) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { try { total += fs.statSync(p).size; } catch { /* ignore */ } } } };
  walk(dir); return total;
}

function register(app, { sync }) {
  const A = (perm) => requirePermission(perm);

  // ---------------------------------------------------------------- overview
  app.get('/api/admin/overview', A('admin.overview'), (req, res) => {
    const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
    res.json({
      users: get('SELECT COUNT(*) c FROM users WHERE is_guest = 0').c,
      guests: get('SELECT COUNT(*) c FROM users WHERE is_guest = 1').c,
      activeUsers7d: get('SELECT COUNT(*) c FROM users WHERE last_seen_at > ?', weekAgo).c,
      projects: get('SELECT COUNT(*) c FROM projects').c,
      published: get("SELECT COUNT(*) c FROM published_liveries WHERE status = 'published'").c,
      templates: get("SELECT COUNT(*) c FROM vehicle_templates WHERE status = 'active'").c,
      vehicles: get("SELECT COUNT(*) c FROM vehicles WHERE status = 'active'").c,
      presets: get("SELECT COUNT(*) c FROM presets WHERE status = 'published'").c,
      openReports: get("SELECT COUNT(*) c FROM reports WHERE status = 'open'").c,
    });
  });

  // ---------------------------------------------------------------- sync dashboard
  app.get('/api/admin/sync', A('templates.manage'), async (req, res) => {
    const status = sync.status();
    const runs = all('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 30').map((r) => sync.serializeRun(r));
    const events = all("SELECT e.*, v.name vehicle FROM sync_events e LEFT JOIN vehicles v ON v.id = e.vehicle_id ORDER BY e.id DESC LIMIT 100");
    const failed = all("SELECT e.*, v.name vehicle FROM sync_events e LEFT JOIN vehicles v ON v.id = e.vehicle_id WHERE e.kind IN ('download_failed','sync_failed') ORDER BY e.id DESC LIMIT 30");
    const newest = all("SELECT name, category, created_at FROM vehicles WHERE is_demo = 0 ORDER BY id DESC LIMIT 10");
    const updated = all(`SELECT v.name vehicle, t.original_filename, tv.version, tv.created_at FROM template_versions tv JOIN vehicle_templates t ON t.id = tv.template_id JOIN vehicles v ON v.id = t.vehicle_id WHERE tv.version > 1 ORDER BY tv.id DESC LIMIT 20`);
    res.json({ status, runs, events, failed, newestVehicles: newest, updatedTemplates: updated });
  });

  app.get('/api/admin/sync/probe', A('templates.manage'), rateLimit('probe', { windowMs: 60000, max: 10 }), async (req, res) => {
    const src = sync.sourceFactory();
    res.json({ source: src.type, ...(await src.probe()) });
  });

  app.post('/api/admin/sync/run', A('sync.run'), rateLimit('syncrun', { windowMs: 60000, max: 5 }), (req, res) => {
    if (sync.running) return res.status(409).json({ error: 'A sync is already running' });
    sync.run({ trigger: `manual:${req.user.username || req.user.public_id}` }).catch(() => {});
    res.status(202).json({ started: true });
  });

  // ---------------------------------------------------------------- vehicles & templates
  app.get('/api/admin/vehicles', A('templates.manage'), (req, res) => {
    const rows = all('SELECT * FROM vehicles ORDER BY category, name');
    res.json({ vehicles: rows.map((v) => ({ ...store.serializeVehicle(v, { sections: true, includeInactive: true }), sourceType: v.source_type, sourceKey: v.source_key })) });
  });

  app.patch('/api/admin/vehicles/:id', A('templates.manage'), J, (req, res) => {
    const v = get('SELECT * FROM vehicles WHERE id = ?', Number(req.params.id));
    if (!v) throw new HttpError(404, 'Vehicle not found');
    const b = req.body;
    if (b.name !== undefined) run('UPDATE vehicles SET name = ? WHERE id = ?', String(b.name).trim().slice(0, 80) || v.name, v.id);
    if (b.category !== undefined) run('UPDATE vehicles SET category = ? WHERE id = ?', String(b.category).trim().slice(0, 60) || v.category, v.id);
    if (b.status !== undefined) {
      if (!['active', 'disabled', 'pending', 'removed'].includes(b.status)) throw new HttpError(400, 'Invalid status');
      run('UPDATE vehicles SET status = ?, last_updated_at = ? WHERE id = ?', b.status, now(), v.id);   // "approval" = pending -> active
    }
    if (b.modelKey !== undefined) run('UPDATE vehicles SET model_key = ? WHERE id = ?', b.modelKey ? String(b.modelKey).replace(/[^\w.-]/g, '').slice(0, 60) : null, v.id);
    if (b.mapping !== undefined) run('UPDATE vehicles SET mapping_json = ? WHERE id = ?', b.mapping ? JSON.stringify(b.mapping).slice(0, 20000) : null, v.id);
    res.json({ vehicle: store.serializeVehicle(get('SELECT * FROM vehicles WHERE id = ?', v.id), { sections: true, includeInactive: true }) });
  });

  /**
   * Manual import fallback: admin uploads one PNG for a vehicle/section. Used when automatic discovery is blocked.
   * Same validation and versioning as the sync engine. Query: vehicle (name), category, filename.
   */
  app.post('/api/admin/templates/upload', A('templates.manage'), rateLimit('tplupload', { windowMs: 60000, max: 120 }), RAW, async (req, res) => {
    const name = String(req.query.vehicle || '').trim().slice(0, 80);
    const category = String(req.query.category || 'Uncategorised').trim().slice(0, 60);
    const filename = path.basename(String(req.query.filename || '')).replace(/[^\w .()-]/g, '');
    if (!name || !filename) throw new HttpError(400, 'vehicle and filename are required');
    if (!/\.png$/i.test(filename)) throw new HttpError(400, 'Templates must be PNG files');
    if (!req.rawBody || !req.rawBody.length) throw new HttpError(400, 'No file received');
    const { vehicle, created } = store.upsertVehicle({ sourceKey: `manual:${name.toLowerCase()}`, sourceType: 'manual', name, category });
    const r = await store.upsertTemplateFile({ vehicleId: vehicle.id, sourceFileId: `manual:${filename.toLowerCase()}`, filename, buffer: req.rawBody });
    // manually imported vehicles still go through approval: they stay "pending" until an admin approves, unless query approve=1
    if (req.query.approve === '1') await store.finalizeVehicle(vehicle.id); else await store.finalizeVehicle(vehicle.id).then(() => run("UPDATE vehicles SET status = 'pending' WHERE id = ? AND status = 'active' AND ? = 1", vehicle.id, created ? 1 : 0));
    res.status(201).json({ vehicleId: vehicle.id, vehicleCreated: created, ...r });
  });

  /** Upload a real vehicle .glb (binary glTF). Stored as data/models/<vehicle slug>.glb and linked to the vehicle. */
  app.post('/api/admin/vehicles/:id/model', A('templates.manage'), rateLimit('modelupload', { windowMs: 60000, max: 20 }), RAW_MODEL, (req, res) => {
    const v = get('SELECT * FROM vehicles WHERE id = ?', Number(req.params.id));
    if (!v) throw new HttpError(404, 'Vehicle not found');
    if (!req.rawBody || !models.isGlb(req.rawBody)) throw new HttpError(400, 'Upload a binary glTF (.glb) file');
    models.save(v.slug, req.rawBody, { source: 'upload', filename: String(req.query.filename || '').slice(0, 120) });
    run('UPDATE vehicles SET model_key = ? WHERE id = ?', v.slug, v.id);
    res.status(201).json({ ok: true, modelKey: v.slug });
  });
  app.delete('/api/admin/vehicles/:id/model', A('templates.manage'), (req, res) => {
    const v = get('SELECT * FROM vehicles WHERE id = ?', Number(req.params.id));
    if (!v) throw new HttpError(404, 'Vehicle not found');
    if (v.model_key) models.remove(v.model_key);
    run('UPDATE vehicles SET model_key = NULL WHERE id = ?', v.id);
    res.json({ ok: true });
  });

  app.get('/api/admin/templates/:id/versions', A('templates.manage'), (req, res) => {
    const rows = all('SELECT id, version, width, height, size_bytes, sha256, is_current, created_at FROM template_versions WHERE template_id = ? ORDER BY version DESC', Number(req.params.id));
    res.json({ versions: rows.map((r) => ({ ...r, imageUrl: `/api/template-versions/${r.id}/image` })) });
  });

  app.patch('/api/admin/templates/:id', A('templates.manage'), J, (req, res) => {
    const t = get('SELECT * FROM vehicle_templates WHERE id = ?', Number(req.params.id));
    if (!t) throw new HttpError(404, 'Template not found');
    if (req.body.status) { if (!['active', 'disabled', 'removed'].includes(req.body.status)) throw new HttpError(400, 'Invalid status'); run('UPDATE vehicle_templates SET status = ? WHERE id = ?', req.body.status, t.id); }
    if (req.body.role) { if (!['left', 'right', 'front', 'back', 'top', 'bottom', 'other'].includes(req.body.role)) throw new HttpError(400, 'Invalid role'); run('UPDATE vehicle_templates SET role = ? WHERE id = ?', req.body.role, t.id); }
    run('UPDATE vehicles SET template_version = template_version + 1 WHERE id = ?', t.vehicle_id);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- community moderation
  app.get('/api/admin/reports', A('community.moderate'), (req, res) => {
    const status = ['open', 'resolved', 'dismissed'].includes(req.query.status) ? req.query.status : 'open';
    const rows = all('SELECT r.*, u.username reporter FROM reports r JOIN users u ON u.id = r.reporter_id WHERE r.status = ? ORDER BY r.created_at DESC LIMIT 200', status);
    const out = rows.map((r) => {
      let target = null;
      if (r.target_type === 'design') { const d = get('SELECT public_id, title, status, author_id FROM published_liveries WHERE id = ?', r.target_id); if (d) target = { id: d.public_id, title: d.title, status: d.status, author: (get('SELECT username FROM users WHERE id = ?', d.author_id) || {}).username }; }
      else if (r.target_type === 'preset') { const d = get('SELECT public_id, name title, status FROM presets WHERE id = ?', r.target_id); if (d) target = { id: d.public_id, title: d.title, status: d.status }; }
      else if (r.target_type === 'user') { const d = get('SELECT username, banned FROM users WHERE id = ?', r.target_id); if (d) target = { id: d.username, title: d.username, status: d.banned ? 'banned' : 'active' }; }
      else { const d = get('SELECT id, body, status FROM comments WHERE id = ?', r.target_id); if (d) target = { id: d.id, title: d.body.slice(0, 80), status: d.status }; }
      return { id: r.id, targetType: r.target_type, targetId: r.target_id, target, reason: r.reason, details: r.details, reporter: r.reporter, status: r.status, createdAt: r.created_at };
    });
    res.json({ reports: out });
  });

  app.post('/api/admin/reports/:id/resolve', A('community.moderate'), J, (req, res) => {
    const r = get('SELECT * FROM reports WHERE id = ?', Number(req.params.id));
    if (!r) throw new HttpError(404, 'Report not found');
    const action = String(req.body.action || 'dismiss');
    if (action === 'remove') {
      if (r.target_type === 'design') run("UPDATE published_liveries SET status = 'removed', updated_at = ? WHERE id = ?", now(), r.target_id);
      else if (r.target_type === 'preset') run("UPDATE presets SET status = 'removed' WHERE id = ?", r.target_id);
      else if (r.target_type === 'comment') run("UPDATE comments SET status = 'removed' WHERE id = ?", r.target_id);
      else throw new HttpError(400, 'Use user management to act on accounts');
    } else if (action === 'hide') {
      if (r.target_type === 'design') run("UPDATE published_liveries SET status = 'hidden', updated_at = ? WHERE id = ?", now(), r.target_id);
      else if (r.target_type === 'preset') run("UPDATE presets SET status = 'hidden' WHERE id = ?", r.target_id);
    }
    run('UPDATE reports SET status = ?, resolved_by = ?, resolution_note = ?, resolved_at = ? WHERE id = ?', action === 'dismiss' ? 'dismissed' : 'resolved', req.user.id, String(req.body.note || '').slice(0, 300), now(), r.id);
    res.json({ ok: true });
  });

  app.get('/api/admin/designs', A('community.moderate'), (req, res) => {
    const rows = all("SELECT d.public_id, d.title, d.status, d.featured, d.like_count, d.created_at, u.username author FROM published_liveries d JOIN users u ON u.id = d.author_id ORDER BY d.created_at DESC LIMIT 200");
    res.json({ designs: rows.map((d) => ({ id: d.public_id, title: d.title, status: d.status, featured: !!d.featured, likes: d.like_count, createdAt: d.created_at, author: d.author })) });
  });
  app.patch('/api/admin/designs/:id', A('community.moderate'), J, (req, res) => {
    const d = get('SELECT id FROM published_liveries WHERE public_id = ?', req.params.id);
    if (!d) throw new HttpError(404, 'Design not found');
    if (req.body.status !== undefined) { if (!['published', 'hidden', 'removed'].includes(req.body.status)) throw new HttpError(400, 'Invalid status'); run('UPDATE published_liveries SET status = ?, updated_at = ? WHERE id = ?', req.body.status, now(), d.id); }
    if (req.body.featured !== undefined) run('UPDATE published_liveries SET featured = ? WHERE id = ?', req.body.featured ? 1 : 0, d.id);
    res.json({ ok: true });
  });
  app.get('/api/admin/presets', A('community.moderate'), (req, res) => {
    const rows = all("SELECT p.public_id, p.name, p.category, p.status, p.is_system, u.username author FROM presets p LEFT JOIN users u ON u.id = p.author_id WHERE p.is_system = 0 ORDER BY p.id DESC LIMIT 200");
    res.json({ presets: rows.map((p) => ({ id: p.public_id, name: p.name, category: p.category, status: p.status, author: p.author })) });
  });
  app.patch('/api/admin/presets/:id', A('community.moderate'), J, (req, res) => {
    if (!['published', 'hidden', 'removed'].includes(req.body.status)) throw new HttpError(400, 'Invalid status');
    run('UPDATE presets SET status = ? WHERE public_id = ?', req.body.status, req.params.id);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- users
  app.get('/api/admin/users', A('users.manage'), (req, res) => {
    const q = `%${String(req.query.q || '').toLowerCase().replace(/[%_]/g, '')}%`;
    const rows = all("SELECT u.id, u.public_id, u.username, u.display_name, u.role, u.banned, u.ban_reason, u.created_at, u.last_seen_at, (SELECT GROUP_CONCAT(provider) FROM oauth_identities WHERE user_id = u.id) providers FROM users u WHERE u.is_guest = 0 AND (LOWER(COALESCE(u.username,'')) LIKE ? OR LOWER(COALESCE(u.display_name,'')) LIKE ?) ORDER BY u.created_at DESC LIMIT 100", q, q);
    res.json({ users: rows.map((u) => ({ id: u.public_id, username: u.username, displayName: u.display_name, role: u.role, banned: !!u.banned, banReason: u.ban_reason, createdAt: u.created_at, lastSeenAt: u.last_seen_at, providers: u.providers ? u.providers.split(',') : [] })) });
  });
  app.patch('/api/admin/users/:id', A('users.manage'), J, (req, res) => {
    const u = get('SELECT * FROM users WHERE public_id = ? AND is_guest = 0', req.params.id);
    if (!u) throw new HttpError(404, 'User not found');
    if (u.id === req.user.id) throw new HttpError(400, 'You cannot change your own role or suspend yourself');
    if (req.body.role !== undefined) {
      if (!['user', 'moderator', 'admin'].includes(req.body.role)) throw new HttpError(400, 'Invalid role');
      if (req.body.role === 'admin' && req.user.role !== 'admin') throw new HttpError(403, 'Only admins can create admins');
      run('UPDATE users SET role = ? WHERE id = ?', req.body.role, u.id);
    }
    if (req.body.banned !== undefined) {
      if (u.role === 'admin' && req.user.role !== 'admin') throw new HttpError(403, 'Only admins can suspend admins');
      run('UPDATE users SET banned = ?, ban_reason = ? WHERE id = ?', req.body.banned ? 1 : 0, req.body.banned ? String(req.body.reason || '').slice(0, 200) : null, u.id);
      if (req.body.banned) run('DELETE FROM sessions WHERE user_id = ?', u.id);
    }
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- system
  app.get('/api/admin/system', A('system.view'), async (req, res) => {
    let dbOk = true; let dbInfo = {};
    try { dbInfo = { integrity: db.prepare('PRAGMA quick_check').get().quick_check, journal: db.prepare('PRAGMA journal_mode').get().journal_mode, migrations: get('SELECT COUNT(*) c FROM schema_migrations').c }; dbOk = dbInfo.integrity === 'ok'; } catch (e) { dbOk = false; dbInfo = { error: e.message }; }
    let dbFile = 0; try { dbFile = fs.statSync(config.dbPath).size; } catch { /* ignore */ }
    const t0 = Date.now(); get('SELECT 1'); const dbMs = Date.now() - t0;
    res.json({
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000), node: process.version, memoryMb: Math.round(process.memoryUsage().rss / 1048576),
      database: { ok: dbOk, ms: dbMs, sizeBytes: dbFile, ...dbInfo },
      storage: { templatesBytes: dirSize(config.dirs.templates), uploadsBytes: dirSize(config.dirs.uploads), thumbsBytes: dirSize(config.dirs.thumbs), logsBytes: dirSize(config.dirs.logs) },
      oauth: { discordConfigured: !!(config.oauth.discord.clientId && config.oauth.discord.clientSecret), robloxConfigured: !!(config.oauth.roblox.clientId && config.oauth.roblox.clientSecret) },
      sync: { source: sync.status().source, configured: sync.status().sourceConfigured },
      errors24h: get("SELECT COUNT(*) c FROM error_log WHERE created_at > ?", new Date(Date.now() - 86400000).toISOString()).c,
      permissions: ALL_PERMS,
    });
  });
  app.get('/api/admin/errors', A('system.view'), (req, res) => {
    res.json({ errors: all('SELECT id, created_at, message, path, stack FROM error_log ORDER BY id DESC LIMIT 100') });
  });
}

module.exports = { register };
