'use strict';
const config = require('./config');
const { get, all, run, insert, now } = require('./db');
const { token, sha256, publicId } = require('./security');
const { HttpError } = require('./router');

const DAY = 86400000;

function createSession(res, userId, { guest = false, guestUserId = null, req } = {}) {
  const raw = token(32);
  const csrf = token(24);
  const expires = new Date(Date.now() + (guest ? config.session.guestDays : config.session.userDays) * DAY).toISOString();
  insert(
    'INSERT INTO sessions(token_hash, user_id, csrf_token, guest_user_id, expires_at, ip, user_agent) VALUES (?,?,?,?,?,?,?)',
    sha256(raw), userId, csrf, guestUserId, expires, req ? req.ip : null, req ? String(req.headers['user-agent'] || '').slice(0, 200) : null,
  );
  res.cookie(config.session.cookie, raw, {
    maxAge: (guest ? config.session.guestDays : config.session.userDays) * 86400,
    secure: config.cookieSecure, httpOnly: true, sameSite: 'Lax',
  });
  return raw;
}

/** Loads req.session / req.user from the cookie. Tokens are stored hashed. */
function sessionMiddleware(req, res, next) {
  const raw = req.cookies[config.session.cookie];
  req.session = null; req.user = null;
  if (!raw) return next();
  const s = get('SELECT * FROM sessions WHERE token_hash = ?', sha256(raw));
  if (!s) { res.clearCookie(config.session.cookie, { secure: config.cookieSecure }); return next(); }
  const t = Date.now();
  const idle = t - Date.parse(s.last_seen_at) > config.session.idleDays * DAY;
  if (Date.parse(s.expires_at) < t || idle) {
    run('DELETE FROM sessions WHERE id = ?', s.id);
    res.clearCookie(config.session.cookie, { secure: config.cookieSecure });
    return next();
  }
  const user = get('SELECT * FROM users WHERE id = ?', s.user_id);
  if (!user || user.banned) {
    run('DELETE FROM sessions WHERE id = ?', s.id);
    return next();
  }
  // touch at most once a minute
  if (t - Date.parse(s.last_seen_at) > 60000) {
    run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', now(), s.id);
    run('UPDATE users SET last_seen_at = ? WHERE id = ?', now(), user.id);
  }
  req.session = s; req.user = user;
  next();
}

function destroySession(req, res) {
  if (req.session) run('DELETE FROM sessions WHERE id = ?', req.session.id);
  res.clearCookie(config.session.cookie, { secure: config.cookieSecure });
}

function createGuest() {
  const pid = publicId();
  const id = insert('INSERT INTO users(public_id, username, display_name, is_guest) VALUES (?, NULL, ?, 1)', pid, 'Guest');
  return get('SELECT * FROM users WHERE id = ?', id);
}

const requireAuth = (req, res, next) => (req.user ? next() : next(new HttpError(401, 'Please continue as a guest or sign in first.')));
const requireAccount = (req, res, next) => {
  if (!req.user) return next(new HttpError(401, 'Sign in required'));
  if (req.user.is_guest) return next(new HttpError(403, 'This needs a Discord or Roblox account. Guests can still design and export.'));
  next();
};

const ALL_PERMS = ['admin.overview', 'templates.manage', 'sync.run', 'community.moderate', 'users.manage', 'system.view'];
function permissionsFor(user) {
  if (!user) return [];
  if (user.role === 'admin') return ALL_PERMS.slice();
  const granted = all('SELECT permission FROM admin_permissions WHERE user_id = ?', user.id).map((r) => r.permission);
  if (user.role === 'moderator' && !granted.includes('community.moderate')) granted.push('community.moderate');
  return granted;
}
/** Server-side permission gate. Never rely on the UI hiding buttons. */
const requirePermission = (perm) => (req, res, next) => {
  if (!req.user || req.user.is_guest) return next(new HttpError(401, 'Sign in required'));
  if (!permissionsFor(req.user).includes(perm)) return next(new HttpError(403, 'You do not have permission to do that'));
  next();
};

function cleanupExpired() {
  run('DELETE FROM sessions WHERE expires_at < ?', now());
  run('DELETE FROM oauth_states WHERE expires_at < ?', now());
  const cutoff = new Date(Date.now() - 60 * DAY).toISOString();
  run('DELETE FROM users WHERE is_guest = 1 AND last_seen_at < ?', cutoff);
}

module.exports = { createSession, sessionMiddleware, destroySession, createGuest, requireAuth, requireAccount, requirePermission, permissionsFor, cleanupExpired, ALL_PERMS };
