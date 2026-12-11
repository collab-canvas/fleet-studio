'use strict';
const config = require('./config');
const { get, all, run, tx } = require('./db');
const { body, HttpError } = require('./router');
const { rateLimit } = require('./security');
const logger = require('./logger');
const S = require('./sessions');
const O = require('./oauth');

const J = body.json(config.limits.jsonBytes);
const authLimiter = rateLimit('auth', { windowMs: 60000, max: 30 });

function publicUser(u) {
  if (!u) return null;
  return { id: u.public_id, username: u.username, displayName: u.display_name, avatar: u.avatar_url, isGuest: !!u.is_guest, role: u.role, bio: u.bio, primaryProvider: u.primary_provider, profileVisibility: u.profile_visibility, joinedAt: u.created_at };
}

function errorPage(res, status, message) {
  const safe = String(message).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  res.status(status).send(`<!doctype html><meta charset="utf-8"><title>Sign-in problem · FleetStudio</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><body class="auth-error"><main class="card center"><h1>Sign-in problem</h1><p>${safe}</p><p><a class="btn primary" href="/signin">Back to sign in</a></p></main></body>`);
}

function register(app) {
  app.get('/api/me', (req, res) => {
    if (!req.user) return res.json({ user: null, csrf: null, providers: { discord: O.isConfigured('discord'), roblox: O.isConfigured('roblox') } });
    const identities = all('SELECT provider, provider_user_id, username, display_name, avatar_url FROM oauth_identities WHERE user_id = ?', req.user.id)
      .map((i) => ({ provider: i.provider, providerUserId: i.provider_user_id, username: i.username, displayName: i.display_name, avatar: i.avatar_url }));
    let pendingGuestProjects = 0;
    if (req.session.guest_user_id) pendingGuestProjects = get('SELECT COUNT(*) c FROM projects WHERE owner_id = ?', req.session.guest_user_id).c;
    res.json({
      user: publicUser(req.user), csrf: req.session.csrf_token, identities, pendingGuestProjects,
      permissions: S.permissionsFor(req.user),
      providers: { discord: O.isConfigured('discord'), roblox: O.isConfigured('roblox') },
    });
  });

  // ---- Guest access ----
  app.post('/api/auth/guest', authLimiter, (req, res) => {
    if (req.user) return res.json({ ok: true, existing: true });
    const guest = S.createGuest();
    S.createSession(res, guest.id, { guest: true, req });
    res.json({ ok: true });
  });

  // ---- Sign in (browser redirects) ----
  app.get('/auth/:provider/login', authLimiter, (req, res) => {
    try {
      const guestId = req.user && req.user.is_guest ? req.user.id : null;
      if (req.user && !req.user.is_guest) return res.redirect('/projects');
      res.redirect(O.beginAuth(req.params.provider, { mode: 'login', guestUserId: guestId }));
    } catch (e) { errorPage(res, e.status || 500, e.message); }
  });

  // ---- Connect another provider to the logged in account ----
  app.post('/api/auth/link/:provider', authLimiter, S.requireAccount, (req, res) => {
    res.json({ url: O.beginAuth(req.params.provider, { mode: 'link', userId: req.user.id }) });
  });

  // ---- Shared callback for both providers ----
  app.get('/auth/:provider/callback', authLimiter, async (req, res) => {
    const provider = req.params.provider;
    try {
      if (!O.PROVIDERS.includes(provider)) throw new HttpError(404, 'Unknown provider');
      if (req.query.error) throw new HttpError(400, req.query.error === 'access_denied' ? 'Sign-in was cancelled.' : 'The provider reported an error.');
      const st = O.consumeState(provider, req.query.state);
      if (!req.query.code) throw new HttpError(400, 'Missing authorization code');
      const profile = await O.exchangeAndFetchProfile(provider, String(req.query.code), st.code_verifier);

      if (st.mode === 'link') {
        // The session that started the link must still be the one finishing it.
        if (!req.user || req.user.id !== st.user_id) throw new HttpError(403, 'Your session changed during linking. Please try again.');
        O.linkProfile(req.user.id, profile);
        return res.redirect('/account?linked=' + provider);
      }
      const user = O.loginWithProfile(profile);
      if (user.banned) throw new HttpError(403, 'This account has been suspended.');
      // Rotate: kill any previous session (e.g. the guest session) and start a fresh one.
      if (req.session) S.destroySession(req, res);
      const guestId = st.guest_user_id && get('SELECT id FROM users WHERE id = ? AND is_guest = 1', st.guest_user_id) ? st.guest_user_id : null;
      S.createSession(res, user.id, { guest: false, guestUserId: guestId, req });
      res.redirect(guestId && get('SELECT 1 FROM projects WHERE owner_id = ?', guestId) ? '/projects?claimGuest=1' : '/projects');
    } catch (e) {
      if (!(e instanceof HttpError) || e.status >= 500) logger.error('oauth callback failed', e, req.path);
      errorPage(res, e.status || 500, e.message || 'Sign-in failed');
    }
  });

  app.post('/api/auth/unlink/:provider', S.requireAccount, (req, res) => {
    if (!O.PROVIDERS.includes(req.params.provider)) throw new HttpError(404, 'Unknown provider');
    O.unlinkProvider(req.user.id, req.params.provider);
    res.json({ ok: true });
  });

  app.post('/api/auth/primary', S.requireAccount, J, (req, res) => {
    const p = req.body.provider;
    if (!get('SELECT 1 FROM oauth_identities WHERE user_id = ? AND provider = ?', req.user.id, p)) throw new HttpError(400, 'Connect that account first');
    run('UPDATE users SET primary_provider = ? WHERE id = ?', p, req.user.id);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout', (req, res) => { S.destroySession(req, res); res.json({ ok: true }); });

  /** Move projects created as a guest into the signed-in account (only the guest session that started this login). */
  app.post('/api/auth/transfer-guest', S.requireAccount, (req, res) => {
    const gid = req.session.guest_user_id;
    if (!gid) return res.json({ moved: 0 });
    const guest = get('SELECT * FROM users WHERE id = ? AND is_guest = 1', gid);
    if (!guest) return res.json({ moved: 0 });
    const moved = tx(() => {
      const n = get('SELECT COUNT(*) c FROM projects WHERE owner_id = ?', gid).c;
      run('UPDATE projects SET owner_id = ? WHERE owner_id = ?', req.user.id, gid);
      run('UPDATE uploads SET owner_id = ? WHERE owner_id = ?', req.user.id, gid);
      run('DELETE FROM users WHERE id = ?', gid);
      run('UPDATE sessions SET guest_user_id = NULL WHERE id = ?', req.session.id);
      return n;
    });
    res.json({ moved });
  });

  // ---- Profile ----
  app.patch('/api/profile', S.requireAccount, J, (req, res) => {
    const b = req.body; const u = req.user;
    if (b.username !== undefined) {
      const name = String(b.username).trim();
      if (!/^[A-Za-z0-9_.-]{3,24}$/.test(name)) throw new HttpError(400, 'Username must be 3-24 characters: letters, numbers, _ . -');
      const clash = get('SELECT id FROM users WHERE username = ? AND id != ?', name, u.id);
      if (clash) throw new HttpError(409, 'That username is taken');
      run('UPDATE users SET username = ? WHERE id = ?', name, u.id);
    }
    if (b.bio !== undefined) run('UPDATE users SET bio = ? WHERE id = ?', String(b.bio).slice(0, 500), u.id);
    if (b.displayName !== undefined) run('UPDATE users SET display_name = ? WHERE id = ?', String(b.displayName).slice(0, 40), u.id);
    if (b.profileVisibility !== undefined) {
      if (!['public', 'private'].includes(b.profileVisibility)) throw new HttpError(400, 'Invalid visibility');
      run('UPDATE users SET profile_visibility = ? WHERE id = ?', b.profileVisibility, u.id);
    }
    res.json({ user: publicUser(get('SELECT * FROM users WHERE id = ?', u.id)) });
  });
}

module.exports = { register, publicUser };
