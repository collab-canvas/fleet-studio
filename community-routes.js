'use strict';
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { get, all, run, insert, tx, now } = require('./db');
const { body, HttpError } = require('./router');
const { rateLimit, publicId } = require('./security');
const { requireAuth, requireAccount, permissionsFor } = require('./sessions');
const imaging = require('./imaging');
const store = require('./store');
const projects = require('./projects-routes');

const J = body.json(config.limits.projectBytes);
const writeLimiter = rateLimit('community-write', { windowMs: 60000, max: 30 });

const CATEGORIES = ['Police', 'Sheriff', 'State Trooper', 'Highway Patrol', 'Fire Department', 'EMS', 'Ambulance', 'Security', 'Civilian', 'Custom Departments'];
const REPORT_REASONS = ['Inappropriate or offensive', 'Copyright or stolen artwork', 'Spam', 'Impersonation', 'Hate or harassment', 'Other'];
const canModerate = (u) => !!u && !u.is_guest && permissionsFor(u).includes('community.moderate');

// ------------------------------------------------------------------ preset validation (user supplied)
const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgba?\([\d\s.,%]+\)|transparent)$/;
const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const color = (v, d = '#ffffff') => (typeof v === 'string' && COLOR_RE.test(v) ? v : d);

function sanitizeObject(o) {
  if (!o || typeof o !== 'object') return null;
  const base = { name: typeof o.name === 'string' ? o.name.slice(0, 40) : undefined, opacity: o.opacity === undefined ? undefined : num(o.opacity, 0, 1, 1), angle: o.angle === undefined ? undefined : num(o.angle, -360, 360, 0) };
  switch (o.type) {
    case 'rect': return { ...base, type: 'rect', x: num(o.x, -1, 2, 0), y: num(o.y, -1, 2, 0), w: num(o.w, 0, 3, 0.1), h: num(o.h, 0, 3, 0.1), fill: color(o.fill) };
    case 'ellipse': return { ...base, type: 'ellipse', x: num(o.x, -1, 2, 0), y: num(o.y, -1, 2, 0), w: num(o.w, 0, 3, 0.1), h: num(o.h, 0, 3, 0.1), fill: color(o.fill), stroke: o.stroke ? color(o.stroke) : undefined, strokeWidth: num(o.strokeWidth, 0, 0.2, 0) };
    case 'polygon': {
      if (!Array.isArray(o.points) || o.points.length < 3 || o.points.length > 64) return null;
      return { ...base, type: 'polygon', points: o.points.map((p) => [num(p[0], -1, 2, 0), num(p[1], -1, 2, 0)]), fill: color(o.fill) };
    }
    case 'line': return { ...base, type: 'line', x1: num(o.x1, -1, 2, 0), y1: num(o.y1, -1, 2, 0), x2: num(o.x2, -1, 2, 1), y2: num(o.y2, -1, 2, 1), stroke: color(o.stroke), strokeWidth: num(o.strokeWidth, 0.001, 0.3, 0.02) };
    case 'text': return { ...base, type: 'text', cx: num(o.cx, -1, 2, 0.5), cy: num(o.cy, -1, 2, 0.5), size: num(o.size, 0.01, 1, 0.1), text: String(o.text || '').slice(0, 40), fill: color(o.fill, '#000000'), font: String(o.font || 'Arial').replace(/[^\w \-]/g, '').slice(0, 40) || 'Arial', bold: !!o.bold, spacing: o.spacing === undefined ? undefined : num(o.spacing, -200, 1000, 0) };
    default: return null;
  }
}
function sanitizePresetData(d) {
  if (!d || typeof d !== 'object' || typeof d.sections !== 'object') throw new HttpError(400, 'Invalid preset data');
  const out = { version: 1, style: 'custom', sections: {} };
  let total = 0;
  for (const role of ['left', 'right', 'front', 'back', 'top', 'bottom', 'other']) {
    const arr = d.sections[role];
    if (!Array.isArray(arr)) continue;
    out.sections[role] = [];
    for (const o of arr) {
      if (++total > 600) throw new HttpError(400, 'Preset has too many elements');
      const s = sanitizeObject(o); if (s) { Object.keys(s).forEach((k) => s[k] === undefined && delete s[k]); out.sections[role].push(s); }
    }
  }
  if (!Object.values(out.sections).some((a) => a.length)) throw new HttpError(400, 'Preset is empty');
  return out;
}

// ------------------------------------------------------------------ serializers
function serializeDesign(r, userId, { withData = false } = {}) {
  const author = get('SELECT username, display_name, avatar_url, profile_visibility FROM users WHERE id = ?', r.author_id) || {};
  const v = r.vehicle_id ? get('SELECT slug, name, category FROM vehicles WHERE id = ?', r.vehicle_id) : null;
  const out = {
    id: r.public_id, title: r.title, description: r.description, category: r.category, department: r.department, featured: !!r.featured,
    likeCount: r.like_count, remixCount: r.remix_count, createdAt: r.created_at, updatedAt: r.updated_at, status: r.status,
    thumbnailUrl: r.thumbnail_path ? `/api/community/designs/${r.public_id}/thumb?r=${encodeURIComponent(r.updated_at)}` : null,
    author: { username: author.username, displayName: author.display_name, avatar: author.avatar_url },
    vehicle: v ? { slug: v.slug, name: v.name, category: v.category } : null,
    liked: userId ? !!get('SELECT 1 FROM likes WHERE user_id = ? AND design_id = ?', userId, r.id) : false,
    favourited: userId ? !!get("SELECT 1 FROM favourites WHERE user_id = ? AND target_type = 'design' AND target_id = ?", userId, r.id) : false,
    commentCount: get("SELECT COUNT(*) c FROM comments WHERE design_id = ? AND status = 'visible'", r.id).c,
  };
  if (withData) out.data = JSON.parse(r.data);
  return out;
}

function serializePreset(r, userId, { withData = false } = {}) {
  const author = r.author_id ? get('SELECT username FROM users WHERE id = ?', r.author_id) : null;
  const out = {
    id: r.public_id, name: r.name, category: r.category, description: r.description, isSystem: !!r.is_system, uses: r.uses,
    author: author ? author.username : (r.is_system ? 'FleetStudio' : null), vehicleScope: r.vehicle_scope === '*' ? '*' : JSON.parse(r.vehicle_scope), createdAt: r.created_at, status: r.status,
    favourited: userId ? !!get("SELECT 1 FROM favourites WHERE user_id = ? AND target_type = 'preset' AND target_id = ?", userId, r.id) : false,
    mine: !!userId && r.author_id === userId,
  };
  if (withData) out.data = JSON.parse(r.data);
  return out;
}

function sortClause(sort) {
  if (sort === 'popular') return 'like_count DESC, remix_count DESC, created_at DESC';
  if (sort === 'featured') return 'featured DESC, like_count DESC, created_at DESC';
  return 'created_at DESC';
}

function register(app) {
  // ================================================================== home
  app.get('/api/home', (req, res) => {
    const uid = req.user && req.user.id;
    let featured = all("SELECT * FROM published_liveries WHERE status = 'published' AND featured = 1 ORDER BY updated_at DESC LIMIT 6");
    if (!featured.length) featured = all("SELECT * FROM published_liveries WHERE status = 'published' ORDER BY like_count DESC, created_at DESC LIMIT 6");
    const recent = all("SELECT * FROM published_liveries WHERE status = 'published' ORDER BY created_at DESC LIMIT 8");
    const cats = all("SELECT category, COUNT(*) count FROM vehicles WHERE status = 'active' AND is_demo = 0 GROUP BY category ORDER BY category");
    res.json({
      featured: featured.map((r) => serializeDesign(r, uid)), recent: recent.map((r) => serializeDesign(r, uid)),
      vehicleCategories: cats,
      presetCategories: all("SELECT category, COUNT(*) count FROM presets WHERE status = 'published' GROUP BY category").sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category)),
      stats: { vehicles: get("SELECT COUNT(*) c FROM vehicles WHERE status = 'active' AND is_demo = 0").c, presets: get("SELECT COUNT(*) c FROM presets WHERE status = 'published'").c, designs: get("SELECT COUNT(*) c FROM published_liveries WHERE status = 'published'").c },
    });
  });

  // ================================================================== presets
  app.get('/api/presets', (req, res) => {
    const uid = req.user && req.user.id;
    const q = String(req.query.q || '').trim().toLowerCase(); const cat = String(req.query.category || '');
    let rows = all("SELECT * FROM presets WHERE status = 'published' ORDER BY is_system DESC, uses DESC, id");
    if (req.query.mine === '1') { if (!uid) throw new HttpError(401, 'Sign in required'); rows = all("SELECT * FROM presets WHERE author_id = ? AND status != 'removed' ORDER BY id DESC", uid); }
    if (req.query.favourites === '1') { if (!uid) throw new HttpError(401, 'Sign in required'); rows = rows.filter((r) => get("SELECT 1 FROM favourites WHERE user_id = ? AND target_type = 'preset' AND target_id = ?", uid, r.id)); }
    if (cat) rows = rows.filter((r) => r.category === cat);
    if (q) rows = rows.filter((r) => `${r.name} ${r.description} ${r.category}`.toLowerCase().includes(q));
    res.json({ presets: rows.map((r) => serializePreset(r, uid)), categories: CATEGORIES });
  });

  app.get('/api/presets/:id', (req, res) => {
    const r = get("SELECT * FROM presets WHERE public_id = ? AND status != 'removed'", req.params.id);
    if (!r || (r.status === 'hidden' && !(req.user && r.author_id === req.user.id))) throw new HttpError(404, 'Preset not found');
    res.json({ preset: serializePreset(r, req.user && req.user.id, { withData: true }) });
  });

  app.post('/api/presets', requireAccount, writeLimiter, J, (req, res) => {
    const b = req.body;
    const name = String(b.name || '').trim().slice(0, 60);
    if (name.length < 3) throw new HttpError(400, 'Give your preset a name (3+ characters)');
    if (!CATEGORIES.includes(b.category)) throw new HttpError(400, 'Choose a category');
    if (get('SELECT COUNT(*) c FROM presets WHERE author_id = ?', req.user.id).c >= 100) throw new HttpError(400, 'Preset limit reached (100)');
    const data = sanitizePresetData(b.data);
    const id = insert('INSERT INTO presets(public_id, name, category, description, author_id, is_system, vehicle_scope, data, status) VALUES (?,?,?,?,?,0,?,?,?)', publicId(), name, b.category, String(b.description || '').slice(0, 300), req.user.id, '*', JSON.stringify(data), b.visibility === 'private' ? 'hidden' : 'published');
    res.status(201).json({ preset: serializePreset(get('SELECT * FROM presets WHERE id = ?', id), req.user.id) });
  });

  app.delete('/api/presets/:id', requireAccount, (req, res) => {
    const r = get('SELECT * FROM presets WHERE public_id = ?', req.params.id);
    if (!r || r.is_system || (r.author_id !== req.user.id && !canModerate(req.user))) throw new HttpError(404, 'Preset not found');
    run("UPDATE presets SET status = 'removed' WHERE id = ?", r.id);
    res.json({ ok: true });
  });

  app.post('/api/presets/:id/use', requireAuth, (req, res) => {
    run('UPDATE presets SET uses = uses + 1 WHERE public_id = ?', req.params.id);
    res.json({ ok: true });
  });

  // ================================================================== favourites
  app.post('/api/favourites', requireAccount, J, (req, res) => {
    const type = req.body.type;
    if (!['design', 'preset'].includes(type)) throw new HttpError(400, 'Invalid type');
    const target = type === 'design' ? get("SELECT id FROM published_liveries WHERE public_id = ? AND status = 'published'", String(req.body.id)) : get("SELECT id FROM presets WHERE public_id = ? AND status = 'published'", String(req.body.id));
    if (!target) throw new HttpError(404, 'Not found');
    const has = get('SELECT 1 FROM favourites WHERE user_id = ? AND target_type = ? AND target_id = ?', req.user.id, type, target.id);
    if (has) run('DELETE FROM favourites WHERE user_id = ? AND target_type = ? AND target_id = ?', req.user.id, type, target.id);
    else run('INSERT INTO favourites(user_id, target_type, target_id) VALUES (?,?,?)', req.user.id, type, target.id);
    res.json({ favourited: !has });
  });

  // ================================================================== designs (community gallery)
  app.get('/api/community/designs', (req, res) => {
    const uid = req.user && req.user.id; const q = req.query;
    const where = ["d.status = 'published'"]; const args = [];
    if (q.q) { where.push('(LOWER(d.title) LIKE ? OR LOWER(d.description) LIKE ? OR LOWER(d.department) LIKE ?)'); const s = `%${String(q.q).toLowerCase().replace(/[%_]/g, '')}%`; args.push(s, s, s); }
    if (q.category) { where.push('d.category = ?'); args.push(String(q.category)); }
    if (q.department) { where.push('LOWER(d.department) LIKE ?'); args.push(`%${String(q.department).toLowerCase().replace(/[%_]/g, '')}%`); }
    if (q.vehicle) { where.push('d.vehicle_id = (SELECT id FROM vehicles WHERE slug = ?)'); args.push(String(q.vehicle)); }
    if (q.user) { where.push('d.author_id = (SELECT id FROM users WHERE username = ?)'); args.push(String(q.user)); }
    if (q.favourites === '1') { if (!uid) throw new HttpError(401, 'Sign in required'); where.push("d.id IN (SELECT target_id FROM favourites WHERE user_id = ? AND target_type = 'design')"); args.push(uid); }
    const limit = Math.min(60, Number(q.limit) || 24); const offset = Math.max(0, Number(q.offset) || 0);
    const total = get(`SELECT COUNT(*) c FROM published_liveries d WHERE ${where.join(' AND ')}`, ...args).c;
    const rows = all(`SELECT d.* FROM published_liveries d WHERE ${where.join(' AND ')} ORDER BY ${sortClause(q.sort).replace(/(\w+)( DESC)/g, 'd.$1$2')} LIMIT ? OFFSET ?`, ...args, limit, offset);
    res.json({ designs: rows.map((r) => serializeDesign(r, uid)), total });
  });

  app.get('/api/community/designs/:id', (req, res) => {
    const r = get('SELECT * FROM published_liveries WHERE public_id = ?', req.params.id);
    if (!r || (r.status !== 'published' && !(req.user && (req.user.id === r.author_id || canModerate(req.user))))) throw new HttpError(404, 'Design not found');
    res.json({ design: serializeDesign(r, req.user && req.user.id, { withData: true }) });
  });

  app.get('/api/community/designs/:id/thumb', (req, res) => {
    const r = get('SELECT thumbnail_path, status FROM published_liveries WHERE public_id = ?', req.params.id);
    if (!r || !r.thumbnail_path || r.status === 'removed') throw new HttpError(404, 'No thumbnail');
    res.sendFile(path.join(config.dataDir, r.thumbnail_path), { cacheControl: 'public, max-age=3600' });
  });

  app.post('/api/community/designs', requireAccount, writeLimiter, J, async (req, res) => {
    const b = req.body;
    const p = get('SELECT * FROM projects WHERE public_id = ? AND owner_id = ?', String(b.projectId || ''), req.user.id);
    if (!p) throw new HttpError(404, 'Project not found');
    const title = String(b.title || p.name).trim().slice(0, 80);
    if (title.length < 3) throw new HttpError(400, 'Title must be at least 3 characters');
    const category = CATEGORIES.includes(b.category) ? b.category : 'Custom Departments';
    const data = JSON.parse(p.data);
    if (!Object.values(data.sections).some((s) => s.canvas.objects.length)) throw new HttpError(400, 'Add some artwork before publishing.');
    const existing = get('SELECT * FROM published_liveries WHERE project_id = ? AND author_id = ?', p.id, req.user.id);
    let id; let pid;
    if (existing) {
      id = existing.id; pid = existing.public_id;
      run("UPDATE published_liveries SET title=?, description=?, category=?, department=?, data=?, status = CASE WHEN status='removed' THEN 'removed' ELSE 'published' END, updated_at=? WHERE id=?", title, String(b.description || '').slice(0, 1000), category, String(b.department || '').slice(0, 60), p.data, now(), id);
    } else {
      pid = publicId();
      id = insert('INSERT INTO published_liveries(public_id, author_id, project_id, vehicle_id, title, description, category, department, data) VALUES (?,?,?,?,?,?,?,?,?)', pid, req.user.id, p.id, p.vehicle_id, title, String(b.description || '').slice(0, 1000), category, String(b.department || '').slice(0, 60), p.data);
    }
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.thumbnail || ''));
    if (m) {
      try {
        const buf = Buffer.from(m[1], 'base64'); await imaging.inspect(buf, { allow: ['png'] });
        const rel = path.join('thumbs', `design-${id}.webp`);
        await imaging.pipeline(buf).resize({ width: 800, withoutEnlargement: true }).flatten({ background: '#1b2430' }).webp({ quality: 82 }).toFile(path.join(config.dataDir, rel));
        run('UPDATE published_liveries SET thumbnail_path = ? WHERE id = ?', rel, id);
      } catch { /* thumbnail optional */ }
    }
    if (p.visibility === 'private') run("UPDATE projects SET visibility = 'unlisted' WHERE id = ?", p.id);
    res.status(existing ? 200 : 201).json({ design: serializeDesign(get('SELECT * FROM published_liveries WHERE id = ?', id), req.user.id) });
  });

  app.delete('/api/community/designs/:id', requireAccount, (req, res) => {
    const r = get('SELECT * FROM published_liveries WHERE public_id = ?', req.params.id);
    if (!r || (r.author_id !== req.user.id && !canModerate(req.user))) throw new HttpError(404, 'Design not found');
    run("UPDATE published_liveries SET status = 'removed', updated_at = ? WHERE id = ?", now(), r.id);
    res.json({ ok: true });
  });

  app.post('/api/community/designs/:id/like', requireAccount, writeLimiter, (req, res) => {
    const r = get("SELECT * FROM published_liveries WHERE public_id = ? AND status = 'published'", req.params.id);
    if (!r) throw new HttpError(404, 'Design not found');
    const liked = tx(() => {
      const has = get('SELECT 1 FROM likes WHERE user_id = ? AND design_id = ?', req.user.id, r.id);
      if (has) run('DELETE FROM likes WHERE user_id = ? AND design_id = ?', req.user.id, r.id); else run('INSERT INTO likes(user_id, design_id) VALUES (?,?)', req.user.id, r.id);
      run('UPDATE published_liveries SET like_count = (SELECT COUNT(*) FROM likes WHERE design_id = ?) WHERE id = ?', r.id, r.id);
      return !has;
    });
    res.json({ liked, likeCount: get('SELECT like_count FROM published_liveries WHERE id = ?', r.id).like_count });
  });

  /** Remix: copy a published design into the caller's projects. Always a private copy owned by the caller. */
  app.post('/api/community/designs/:id/remix', requireAuth, writeLimiter, (req, res) => {
    const r = get("SELECT * FROM published_liveries WHERE public_id = ? AND status = 'published'", req.params.id);
    if (!r) throw new HttpError(404, 'Design not found');
    const limit = req.user.is_guest ? 20 : 200;
    if (get('SELECT COUNT(*) c FROM projects WHERE owner_id = ?', req.user.id).c >= limit) throw new HttpError(400, `Project limit reached (${limit}).`);
    const pid = publicId();
    const id = insert('INSERT INTO projects(public_id, owner_id, name, vehicle_id, data, remix_of) VALUES (?,?,?,?,?,?)', pid, req.user.id, `${r.title} (remix)`.slice(0, 80), r.vehicle_id, r.data, r.id);
    projects.syncElements(id, JSON.parse(r.data));
    run('UPDATE published_liveries SET remix_count = remix_count + 1 WHERE id = ?', r.id);
    res.status(201).json({ projectId: pid });
  });

  // ---- comments
  app.get('/api/community/designs/:id/comments', (req, res) => {
    const d = get("SELECT id FROM published_liveries WHERE public_id = ? AND status = 'published'", req.params.id);
    if (!d) throw new HttpError(404, 'Design not found');
    const rows = all("SELECT c.id, c.body, c.created_at, c.user_id, u.username, u.display_name, u.avatar_url FROM comments c JOIN users u ON u.id = c.user_id WHERE c.design_id = ? AND c.status = 'visible' ORDER BY c.created_at DESC LIMIT 200", d.id);
    const uid = req.user && req.user.id; const mod = canModerate(req.user);
    res.json({ comments: rows.map((c) => ({ id: c.id, body: c.body, createdAt: c.created_at, author: { username: c.username, displayName: c.display_name, avatar: c.avatar_url }, canDelete: !!uid && (c.user_id === uid || mod) })) });
  });
  app.post('/api/community/designs/:id/comments', requireAccount, rateLimit('comment', { windowMs: 60000, max: 10 }), J, (req, res) => {
    const d = get("SELECT id FROM published_liveries WHERE public_id = ? AND status = 'published'", req.params.id);
    if (!d) throw new HttpError(404, 'Design not found');
    const text = String(req.body.body || '').trim();
    if (!text || text.length > 500) throw new HttpError(400, 'Comments must be 1-500 characters');
    const id = insert('INSERT INTO comments(design_id, user_id, body) VALUES (?,?,?)', d.id, req.user.id, text);
    res.status(201).json({ id });
  });
  app.delete('/api/community/comments/:cid', requireAccount, (req, res) => {
    const c = get('SELECT * FROM comments WHERE id = ?', Number(req.params.cid));
    if (!c || (c.user_id !== req.user.id && !canModerate(req.user))) throw new HttpError(404, 'Comment not found');
    run("UPDATE comments SET status = 'removed' WHERE id = ?", c.id);
    res.json({ ok: true });
  });

  // ================================================================== reports
  app.post('/api/reports', requireAccount, rateLimit('report', { windowMs: 3600000, max: 20 }), J, (req, res) => {
    const b = req.body;
    if (!['design', 'preset', 'user', 'comment'].includes(b.targetType)) throw new HttpError(400, 'Invalid target');
    let target;
    if (b.targetType === 'design') target = get('SELECT id FROM published_liveries WHERE public_id = ?', String(b.targetId));
    else if (b.targetType === 'preset') target = get('SELECT id FROM presets WHERE public_id = ?', String(b.targetId));
    else if (b.targetType === 'user') target = get('SELECT id FROM users WHERE username = ?', String(b.targetId));
    else target = get('SELECT id FROM comments WHERE id = ?', Number(b.targetId));
    if (!target) throw new HttpError(404, 'That item no longer exists');
    if (b.targetType === 'user' && target.id === req.user.id) throw new HttpError(400, 'You cannot report yourself');
    const reason = REPORT_REASONS.includes(b.reason) ? b.reason : 'Other';
    if (get("SELECT 1 FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND status = 'open'", req.user.id, b.targetType, target.id)) return res.json({ ok: true, duplicate: true });
    insert('INSERT INTO reports(reporter_id, target_type, target_id, reason, details) VALUES (?,?,?,?,?)', req.user.id, b.targetType, target.id, reason, String(b.details || '').slice(0, 1000));
    res.status(201).json({ ok: true });
  });
  app.get('/api/report-reasons', (req, res) => res.json({ reasons: REPORT_REASONS }));

  // ================================================================== profiles
  app.get('/api/users/:username', (req, res) => {
    const u = get('SELECT * FROM users WHERE username = ? AND is_guest = 0 AND banned = 0', req.params.username);
    if (!u) throw new HttpError(404, 'Profile not found');
    const self = req.user && req.user.id === u.id;
    if (u.profile_visibility === 'private' && !self && !canModerate(req.user)) return res.json({ profile: { username: u.username, private: true } });
    const uid = req.user && req.user.id;
    const identities = all('SELECT provider, username, display_name FROM oauth_identities WHERE user_id = ?', u.id).map((i) => ({ provider: i.provider, username: i.username, displayName: i.display_name }));
    const designs = all("SELECT * FROM published_liveries WHERE author_id = ? AND status = 'published' ORDER BY created_at DESC LIMIT 60", u.id).map((r) => serializeDesign(r, uid));
    const favs = all("SELECT d.* FROM favourites f JOIN published_liveries d ON d.id = f.target_id WHERE f.user_id = ? AND f.target_type = 'design' AND d.status = 'published' ORDER BY f.created_at DESC LIMIT 60", u.id).map((r) => serializeDesign(r, uid));
    const presets = all("SELECT * FROM presets WHERE author_id = ? AND status = 'published' ORDER BY id DESC LIMIT 60", u.id).map((r) => serializePreset(r, uid));
    res.json({ profile: { username: u.username, displayName: u.display_name, avatar: u.avatar_url, bio: u.bio, joinedAt: u.created_at, identities, designs, favouriteDesigns: favs, presets, isSelf: !!self } });
  });
}

module.exports = { register, CATEGORIES, sanitizePresetData, serializeDesign, serializePreset };
