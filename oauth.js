'use strict';
/**
 * Real OAuth2 authorization-code flow with PKCE (S256) for Discord and Roblox.
 * - state: random, single use, stored server-side with the PKCE verifier, expires in 10 minutes
 * - access tokens are used once to fetch the profile and then discarded (never stored, never sent to the browser)
 * - client secrets only ever live in environment variables on the server
 */
const crypto = require('crypto');
const config = require('./config');
const { get, run, insert, tx, now } = require('./db');
const { token, publicId } = require('./security');
const { HttpError } = require('./router');

const PROVIDERS = ['discord', 'roblox'];

function isConfigured(provider) {
  const p = config.oauth[provider];
  return !!(p && p.clientId && p.clientSecret);
}

function pkcePair() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

function beginAuth(provider, { mode, userId = null, guestUserId = null }) {
  if (!PROVIDERS.includes(provider)) throw new HttpError(404, 'Unknown provider');
  if (!isConfigured(provider)) {
    throw new HttpError(503, `${provider === 'discord' ? 'Discord' : 'Roblox'} sign-in is not configured on this server. The administrator must set ${provider.toUpperCase()}_CLIENT_ID and ${provider.toUpperCase()}_CLIENT_SECRET.`);
  }
  const cfg = config.oauth[provider];
  const state = token(32);
  const { verifier, challenge } = pkcePair();
  run('DELETE FROM oauth_states WHERE expires_at < ?', now());
  insert(
    'INSERT INTO oauth_states(state, provider, code_verifier, mode, user_id, guest_user_id, expires_at) VALUES (?,?,?,?,?,?,?)',
    state, provider, verifier, mode, userId, guestUserId, new Date(Date.now() + 10 * 60000).toISOString(),
  );
  const q = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: 'code', scope: cfg.scope,
    state, code_challenge: challenge, code_challenge_method: 'S256',
  });
  if (provider === 'discord') q.set('prompt', 'consent');
  return `${cfg.authorizeUrl}?${q.toString()}`;
}

/** Validates + consumes state. Single use: a replayed callback fails. */
function consumeState(provider, state) {
  if (!state) throw new HttpError(400, 'Missing OAuth state');
  const row = get('SELECT * FROM oauth_states WHERE state = ?', String(state));
  if (!row) throw new HttpError(400, 'Invalid or already used OAuth state. Please try signing in again.');
  run('DELETE FROM oauth_states WHERE state = ?', row.state);
  if (row.provider !== provider) throw new HttpError(400, 'OAuth state/provider mismatch');
  if (Date.parse(row.expires_at) < Date.now()) throw new HttpError(400, 'Sign-in attempt expired. Please try again.');
  return row;
}

async function fetchJson(url, opts) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(url, { ...opts, signal: ctl.signal });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    if (!r.ok) throw new HttpError(502, `Provider responded ${r.status}`);
    return json;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, 'Could not reach the sign-in provider');
  } finally { clearTimeout(timer); }
}

async function exchangeAndFetchProfile(provider, code, verifier) {
  const cfg = config.oauth[provider];
  const form = new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri,
    client_id: cfg.clientId, client_secret: cfg.clientSecret, code_verifier: verifier,
  });
  const tok = await fetchJson(cfg.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: form });
  if (!tok || !tok.access_token) throw new HttpError(502, 'Provider returned no access token');
  const profileRaw = await fetchJson(cfg.userUrl, { headers: { Authorization: `Bearer ${tok.access_token}`, Accept: 'application/json' } });
  // tok is intentionally dropped here
  return normaliseProfile(provider, profileRaw);
}

function normaliseProfile(provider, p) {
  if (!p) throw new HttpError(502, 'Provider returned no profile');
  if (provider === 'discord') {
    if (!p.id) throw new HttpError(502, 'Discord profile missing id');
    return {
      provider, id: String(p.id), username: p.username || null,
      displayName: p.global_name || p.username || null,
      avatar: p.avatar ? `https://cdn.discordapp.com/avatars/${p.id}/${p.avatar}.png?size=256` : null,
    };
  }
  if (!p.sub) throw new HttpError(502, 'Roblox profile missing id');
  return {
    provider, id: String(p.sub), username: p.preferred_username || null,
    displayName: p.nickname || p.name || p.preferred_username || null,
    avatar: p.picture || null,
  };
}

function cleanUsername(s) {
  const base = String(s || 'designer').toLowerCase().replace(/[^a-z0-9_.-]+/g, '').slice(0, 24);
  return base.length >= 3 ? base : (base + 'designer').slice(0, 24);
}
function uniqueUsername(wanted) {
  let name = cleanUsername(wanted); let i = 0;
  while (get('SELECT 1 FROM users WHERE username = ?', name)) { i++; name = cleanUsername(wanted).slice(0, 20) + (1000 + Math.floor(Math.random() * 9000)); if (i > 20) name = 'user' + token(4).toLowerCase().replace(/[^a-z0-9]/g, 'x'); }
  return name;
}

function bootstrapRole(profile) {
  const ids = config.adminBootstrap[profile.provider] || [];
  return ids.includes(profile.id) ? 'admin' : null;
}

/** Sign in with an identity; creates a new FleetStudio account if the identity is new. Never merges by username. */
function loginWithProfile(profile) {
  return tx(() => {
    const existing = get('SELECT * FROM oauth_identities WHERE provider = ? AND provider_user_id = ?', profile.provider, profile.id);
    let userId;
    if (existing) {
      userId = existing.user_id;
      run('UPDATE oauth_identities SET username=?, display_name=?, avatar_url=?, last_login_at=? WHERE id=?', profile.username, profile.displayName, profile.avatar, now(), existing.id);
    } else {
      userId = insert('INSERT INTO users(public_id, username, display_name, avatar_url, is_guest, primary_provider) VALUES (?,?,?,?,0,?)',
        publicId(), uniqueUsername(profile.username || profile.displayName), profile.displayName, profile.avatar, profile.provider);
      insert('INSERT INTO oauth_identities(user_id, provider, provider_user_id, username, display_name, avatar_url, last_login_at) VALUES (?,?,?,?,?,?,?)',
        userId, profile.provider, profile.id, profile.username, profile.displayName, profile.avatar, now());
    }
    const role = bootstrapRole(profile);
    if (role) run("UPDATE users SET role = 'admin' WHERE id = ?", userId);
    return get('SELECT * FROM users WHERE id = ?', userId);
  });
}

/** Link an identity to the logged-in account. Refuses if it belongs to someone else (duplicate detection). */
function linkProfile(userId, profile) {
  return tx(() => {
    const owner = get('SELECT user_id FROM oauth_identities WHERE provider = ? AND provider_user_id = ?', profile.provider, profile.id);
    if (owner && owner.user_id !== userId) {
      throw new HttpError(409, `That ${profile.provider === 'discord' ? 'Discord' : 'Roblox'} account is already connected to a different FleetStudio account. Sign in to that account and disconnect it first - accounts are never merged automatically.`);
    }
    const mine = get('SELECT * FROM oauth_identities WHERE user_id = ? AND provider = ?', userId, profile.provider);
    if (mine && mine.provider_user_id !== profile.id) {
      throw new HttpError(409, `You already have a different ${profile.provider} account connected. Disconnect it first.`);
    }
    if (!mine) {
      insert('INSERT INTO oauth_identities(user_id, provider, provider_user_id, username, display_name, avatar_url, last_login_at) VALUES (?,?,?,?,?,?,?)',
        userId, profile.provider, profile.id, profile.username, profile.displayName, profile.avatar, now());
    } else {
      run('UPDATE oauth_identities SET username=?, display_name=?, avatar_url=?, last_login_at=? WHERE id=?', profile.username, profile.displayName, profile.avatar, now(), mine.id);
    }
    const role = bootstrapRole(profile);
    if (role) run("UPDATE users SET role = 'admin' WHERE id = ?", userId);
    return true;
  });
}

function unlinkProvider(userId, provider) {
  return tx(() => {
    const ids = require('./db').all('SELECT provider FROM oauth_identities WHERE user_id = ?', userId);
    if (!ids.some((i) => i.provider === provider)) throw new HttpError(404, 'That account is not connected');
    if (ids.length <= 1) throw new HttpError(400, 'You cannot disconnect your only sign-in method.');
    run('DELETE FROM oauth_identities WHERE user_id = ? AND provider = ?', userId, provider);
    const u = get('SELECT primary_provider FROM users WHERE id = ?', userId);
    if (u.primary_provider === provider) {
      const other = ids.find((i) => i.provider !== provider).provider;
      run('UPDATE users SET primary_provider = ? WHERE id = ?', other, userId);
    }
  });
}

module.exports = { PROVIDERS, isConfigured, beginAuth, consumeState, exchangeAndFetchProfile, loginWithProfile, linkProfile, unlinkProvider, normaliseProfile, pkcePair };
