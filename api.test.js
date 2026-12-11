'use strict';
const { setupEnv, Client, seedTestFixtures } = require('./helpers');
const dataDir = setupEnv();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const sharp = require('sharp');

const config = require('./config');
const { build } = require('./server');
const { readZip } = require('./zip');
const { resetRateLimits } = require('./security');
// every test client shares 127.0.0.1, so start each test with fresh rate-limit counters
test.beforeEach(() => resetRateLimits());
const db = require('./db');
const { SyncEngine } = require('./sync');
const { localAdapter, driveAdapter } = require('./sources');

let server; let base; let app; let sync;
const png = (w, h, rgba = { r: 20, g: 120, b: 200, alpha: 1 }) => sharp({ create: { width: w, height: h, channels: 4, background: rgba } }).png().toBuffer();
const dataUrl = (b) => 'data:image/png;base64,' + b.toString('base64');
const listen = (handler) => new Promise((res) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => res(s)); });

test.before(async () => {
  const built = build(); app = built.app; sync = built.sync;
  await seedTestFixtures();
  require('./seed-presets').seedPresets();
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); setTimeout(() => process.exit(0), 100).unref(); });

// ------------------------------------------------------------------ basics, guests, CSRF, headers
test('health, security headers and static pages', async () => {
  const c = new Client(base);
  const r = await c.req('GET', '/api/health'); assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  for (const p of ['/', '/signin', '/vehicles', '/projects', '/presets', '/community', '/account', '/admin', '/help', '/editor/abc']) assert.equal((await c.req('GET', p)).status, 200, p);
  assert.equal((await c.req('GET', '/common.js')).status, 200);
  assert.equal((await c.req('GET', '/../config.js')).status, 404, 'no path traversal');
  assert.equal((await c.req('GET', '/%2e%2e/config.js')).status, 404, 'no encoded traversal');
  for (const f of ['/config.js', '/server.js', '/db.js', '/package.json', '/.env', '/.env.example', '/api.test.js', '/editor-routes.js', '/001_init.sql']) assert.equal((await c.req('GET', f)).status, 404, 'server file not served: ' + f);
});

test('guest session, cookie flags, CSRF enforcement', async () => {
  const c = new Client(base); const first = await c.me(); assert.equal(first.user, null);
  const g = await c.req('POST', '/api/auth/guest'); assert.equal(g.status, 200);
  assert.match(g.headers.getSetCookie().join(';'), /HttpOnly/); assert.match(g.headers.getSetCookie().join(';'), /SameSite=Lax/);
  const me = await c.me(); assert.equal(me.user.isGuest, true); assert.ok(me.csrf);
  const noCsrf = await c.json('POST', '/api/projects', { json: { vehicleSlug: 'x' }, csrf: false }); assert.equal(noCsrf.status, 403);
  const crossOrigin = await c.json('POST', '/api/projects', { json: { vehicleSlug: 'x' }, headers: { Origin: 'https://evil.example' } }); assert.equal(crossOrigin.status, 403);
});

// ------------------------------------------------------------------ vehicles, projects, autosave
test('vehicle library: dynamic sections, projects, revisions, reopen', async () => {
  const c = new Client(base); await c.guest();
  const list = (await c.json('GET', '/api/vehicles')).data.vehicles;
  const sedan = list.find((v) => v.name.startsWith('Test Fixture A')); const van = list.find((v) => v.name.startsWith('Test Fixture B'));
  assert.equal(sedan.sections.length, 5); assert.equal(van.sections.length, 5);
  assert.notDeepEqual(sedan.sections.map((s) => s.key), van.sections.map((s) => s.key), 'vehicles have different section sets');
  assert.equal(sedan.sections.find((s) => s.key === 'left-1').width, 1200);
  assert.equal((await c.req('GET', sedan.sections[0].imageUrl)).headers.get('content-type'), 'image/png');

  const created = (await c.json('POST', '/api/projects', { json: { vehicleSlug: sedan.slug, name: 'My test' } })).data.project;
  assert.equal(Object.keys(created.data.sections).length, 5);
  const obj = { type: 'rect', left: 10, top: 10, width: 100, height: 50, fill: '#ff0000', name: 'Block' };
  const data = JSON.parse(JSON.stringify(created.data)); data.sections['left-1'].canvas.objects.push(obj);
  // client tries to lie about dimensions - the server must restore the template's real size
  data.sections['left-1'].width = 5; data.sections['left-1'].height = 5;
  const saved = await c.json('PUT', `/api/projects/${created.id}`, { json: { rev: created.rev, data } }); assert.equal(saved.status, 200); assert.equal(saved.data.rev, 2);
  const stale = await c.json('PUT', `/api/projects/${created.id}`, { json: { rev: 1, data } }); assert.equal(stale.status, 409); assert.equal(stale.data.currentRev, 2);
  const re = (await c.json('GET', `/api/projects/${created.id}`)).data.project;
  assert.equal(re.data.sections['left-1'].canvas.objects[0].name, 'Block'); assert.equal(re.data.sections['left-1'].width, 1200);
  assert.equal(db.get('SELECT COUNT(*) c FROM project_elements WHERE project_id = (SELECT id FROM projects WHERE public_id = ?)', created.id).c, 1);
  const bad = JSON.parse(JSON.stringify(data)); bad.sections['left-1'].versionId = 99999;
  assert.equal((await c.json('PUT', `/api/projects/${created.id}`, { json: { data: bad } })).status, 400);
  // isolation
  const other = new Client(base); await other.guest();
  assert.equal((await other.json('GET', `/api/projects/${created.id}`)).status, 404, 'private project hidden');
  assert.equal((await other.json('PUT', `/api/projects/${created.id}`, { json: { name: 'hack' } })).status, 403);
  assert.equal((await c.json('PUT', `/api/projects/${created.id}`, { json: { visibility: 'public' } })).status, 403, 'guests cannot share');
  const dup = await c.json('POST', `/api/projects/${created.id}/duplicate`); assert.equal(dup.status, 201);
  assert.equal((await c.json('DELETE', `/api/projects/${dup.data.project.id}`)).status, 200);
});

// ------------------------------------------------------------------ uploads
test('uploads: content verification, re-encoding, SVG sanitising, fonts', async () => {
  const c = new Client(base); await c.guest(); const h = { 'Content-Type': 'application/octet-stream' };
  const ok = await c.json('POST', '/api/uploads?name=logo.png', { body: await png(64, 64), headers: h }); assert.equal(ok.status, 201); assert.equal(ok.data.upload.width, 64);
  assert.equal((await c.req('GET', ok.data.upload.url)).headers.get('content-type'), 'image/png');
  assert.equal((await c.json('POST', '/api/uploads', { body: Buffer.from('MZ\x90\x00 not an image at all'), headers: h })).status, 400);
  const evil = Buffer.concat([await png(8, 8), Buffer.from('<?php system($_GET[0]); ?>')]);
  const stored = await c.json('POST', '/api/uploads', { body: evil, headers: h }); assert.equal(stored.status, 201);
  const back = Buffer.from(await (await c.req('GET', stored.data.upload.url)).arrayBuffer()); assert.ok(!back.includes('<?php'), 'trailing payload stripped by re-encode');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" onload="alert(1)"><script>alert(1)</script><rect width="50" height="50" fill="red" onclick="x()"/><image href="https://evil.example/x.png"/><foreignObject><div>x</div></foreignObject><a href="javascript:alert(1)"><circle r="5" fill="url(http://evil/x)"/></a></svg>`;
  const s = await c.json('POST', '/api/uploads?name=a.svg', { body: svg, headers: h }); assert.equal(s.status, 201, JSON.stringify(s.data));
  const clean = await (await c.req('GET', s.data.upload.url)).text();
  assert.ok(clean.includes('<rect') && !/script|onload|onclick|evil|foreignObject|javascript/i.test(clean), clean);
  assert.equal((await c.json('POST', '/api/uploads', { body: '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg"/>', headers: h })).status, 400);
  assert.equal((await c.json('POST', '/api/fonts?family=Evil', { body: Buffer.from('not a font file at all, definitely not'.repeat(5)), headers: h })).status, 400);
  const mirrored = await c.json('POST', '/api/format/mirror', { json: { uploadId: ok.data.upload.id } }); assert.equal(mirrored.status, 201);
  const wide = (await c.json('POST', '/api/uploads', { body: await png(400, 100), headers: h })).data.upload;
  const split = await c.json('POST', '/api/format/split', { json: { uploadId: wide.id, cols: 4, rows: 1 } }); assert.equal(split.data.uploads.length, 4); assert.equal(split.data.uploads[0].width, 100);
  // transparency preserved and trimmed
  const pad = await sharp({ create: { width: 200, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: await png(40, 40, { r: 255, g: 0, b: 0, alpha: 1 }), left: 80, top: 80 }]).png().toBuffer();
  const padUp = (await c.json('POST', '/api/uploads', { body: pad, headers: h })).data.upload;
  const an = (await c.json('POST', '/api/format/analyze', { json: { uploadId: padUp.id } })).data.analysis; assert.equal(an.hasAlpha, true); assert.equal(an.trim.w, 40);
  const trimmed = (await c.json('POST', '/api/format/trim', { json: { uploadId: padUp.id } })).data.upload; assert.equal(trimmed.width, 40);
  // other users cannot use my uploads for server-side ops
  const other = new Client(base); await other.guest(); assert.equal((await other.json('POST', '/api/format/trim', { json: { uploadId: padUp.id } })).status, 404);
});

// ------------------------------------------------------------------ export
test('export: exact size, transparency, original filenames, ZIP round-trip', async () => {
  const c = new Client(base); await c.guest();
  const sedan = (await c.json('GET', '/api/vehicles')).data.vehicles.find((v) => v.name.startsWith('Test Fixture A'));
  const proj = (await c.json('POST', '/api/projects', { json: { vehicleSlug: sedan.slug } })).data.project;
  // transparent artwork with one opaque block; deliberately the WRONG size for left-1 to prove server normalisation
  const art = await sharp({ create: { width: 600, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: await png(100, 100, { r: 255, g: 0, b: 0, alpha: 1 }), left: 0, top: 0 }]).png().toBuffer();
  const ok = await sharp({ create: { width: 800, height: 500, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const body = { projectId: proj.id, sections: sedan.sections.map((s) => ({ key: s.key, png: dataUrl(s.key === 'left-1' ? art : (s.width === 800 ? ok : await0(s))) })) };
  function await0(s) { return Buffer.alloc(0); }
  // build real per-size blank PNGs
  for (const s of body.sections) { const t = sedan.sections.find((x) => x.key === s.key); if (s.png === dataUrl(Buffer.alloc(0))) s.png = dataUrl(await png(t.width, t.height, { r: 0, g: 0, b: 0, alpha: 0 })); }
  const r = await c.req('POST', '/api/export/package', { json: body }); assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/zip');
  const entries = readZip(Buffer.from(await r.arrayBuffer()));
  assert.deepEqual(entries.map((e) => e.name).sort(), ['Back 1.png', 'Front 1.png', 'Left 1.png', 'Right 1.png', 'Top 1.png']);
  for (const e of entries) { const t = sedan.sections.find((s) => s.filename === e.name); const m = await sharp(e.data).metadata(); assert.equal(m.width, t.width, e.name); assert.equal(m.height, t.height, e.name); assert.equal(m.hasAlpha, true); }
  const left = entries.find((e) => e.name === 'Left 1.png'); const px = await sharp(left.data).raw().toBuffer({ resolveWithObject: true });
  assert.equal(px.data[3], 255, 'opaque artwork kept'); assert.equal(px.data[(px.info.width - 1) * 4 + 3], 0, 'transparency kept');
  assert.equal((await c.json('POST', '/api/export/package', { json: { projectId: proj.id, sections: [{ key: 'left-1', png: 'data:image/png;base64,AAAA' }] } })).status, 400, 'invalid PNG refused');
  const other = new Client(base); await other.guest(); assert.equal((await other.json('POST', '/api/export/package', { json: { projectId: proj.id, sections: body.sections } })).status, 404);
  const single = await c.req('POST', '/api/export/package', { json: { ...body, format: 'png', only: 'right-1' } }); assert.equal(single.headers.get('content-type'), 'image/png');
});

// ------------------------------------------------------------------ presets + assist
test('presets are editable layout data; assist builds a layout without any AI service', async () => {
  const c = new Client(base); await c.guest();
  const p = (await c.json('GET', '/api/presets')).data; assert.ok(p.presets.length >= 39); assert.equal(new Set(p.presets.map((x) => x.category)).size, 10);
  const one = (await c.json('GET', `/api/presets/${p.presets[0].id}`)).data.preset; assert.ok(Array.isArray(one.data.sections.left) && one.data.sections.left.length > 3, 'not a flattened image');
  assert.equal((await c.json('POST', '/api/presets', { json: { name: 'x', category: 'Police', data: one.data } })).status, 403, 'guests cannot publish');
  const a = (await c.json('POST', '/api/assist', { json: { prompt: 'Create a police livery with a white base, dark blue and yellow checker stripes, POLICE text and a department badge.' } })).data;
  assert.equal(a.data.style, 'checker'); assert.ok(a.data.sections.left.some((o) => o.type === 'text' && o.text === 'POLICE')); assert.ok(a.data.sections.left.some((o) => o.name === 'Badge'));
});

// ------------------------------------------------------------------ OAuth against mock providers (real PKCE verification)
async function mockProvider(kind) {
  const codes = new Map(); const profiles = { current: null };
  const s = await listen(async (req, res) => {
    const u = new URL(req.url, 'http://x'); let body = ''; for await (const ch of req) body += ch;
    if (u.pathname === '/authorize') { res.end('ok'); return; }
    if (u.pathname === '/token') {
      const f = new URLSearchParams(body); const entry = codes.get(f.get('code'));
      const good = entry && f.get('client_id') === `test-${kind}` && f.get('client_secret') === `secret-${kind[0]}` && crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') === entry.challenge && f.get('redirect_uri') === config.oauth[kind].redirectUri;
      if (!good) { res.statusCode = 400; return res.end('{"error":"invalid_grant"}'); }
      codes.delete(f.get('code')); res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ access_token: 'tok-' + entry.profile, token_type: 'Bearer' }));
    }
    if (u.pathname === '/user') { if (!/^Bearer tok-/.test(req.headers.authorization || '')) { res.statusCode = 401; return res.end('{}'); } res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(profiles[req.headers.authorization.slice(11)])); }
    res.statusCode = 404; res.end();
  });
  const origin = `http://127.0.0.1:${s.address().port}`;
  Object.assign(config.oauth[kind], { authorizeUrl: origin + '/authorize', tokenUrl: origin + '/token', userUrl: origin + '/user' });
  return { server: s, profiles, codes, issue(profileKey, challenge) { const code = crypto.randomBytes(8).toString('hex'); codes.set(code, { challenge, profile: profileKey }); return code; } };
}
/** Follow our own login redirect, then act as the provider and hit the callback. */
async function oauthLogin(client, mock, provider, profileKey, { mode = 'login', tamperState = false } = {}) {
  let url;
  if (mode === 'login') { const r = await client.req('GET', `/auth/${provider}/login`); assert.equal(r.status, 302); url = r.headers.get('location'); }
  else { const r = await client.json('POST', `/api/auth/link/${provider}`); assert.equal(r.status, 200, JSON.stringify(r.data)); url = r.data.url; }
  const u = new URL(url); assert.equal(u.searchParams.get('code_challenge_method'), 'S256'); assert.equal(u.searchParams.get('response_type'), 'code'); assert.ok(u.searchParams.get('state').length >= 32);
  const code = mock.issue(profileKey, u.searchParams.get('code_challenge'));
  const state = tamperState ? 'forged-state' : u.searchParams.get('state');
  return client.req('GET', `/auth/${provider}/callback?code=${code}&state=${state}`);
}

test('OAuth: PKCE + state, login, replay protection, linking, duplicate detection, disconnect rules', async () => {
  const d = await mockProvider('discord'); const rb = await mockProvider('roblox');
  d.profiles['d-alice'] = { id: 'disc-111', username: 'alice', global_name: 'Alice D', avatar: 'abc' };
  d.profiles['d-bob'] = { id: 'disc-222', username: 'bob', global_name: 'Bob', avatar: null };
  d.profiles['d-admin'] = { id: 'admin-discord-1', username: 'boss', global_name: 'Boss', avatar: null };
  rb.profiles['r-alice'] = { sub: 'rbx-555', preferred_username: 'alice', nickname: 'Alice R', picture: 'https://tr.rbxcdn.com/x.png' }; // SAME username as the Discord account
  rb.profiles['r-bob'] = { sub: 'rbx-666', preferred_username: 'bob_rbx', nickname: 'Bob R', picture: null };
  try {
    // forged state is rejected and creates no session
    const bad = new Client(base); await bad.me(); const forged = await oauthLogin(bad, d, 'discord', 'd-alice', { tamperState: true }); assert.equal(forged.status, 400);
    assert.equal((await bad.me()).user, null);
    // successful Discord login; token never reaches the browser
    const alice = new Client(base); await alice.guest(); const guestMe = await alice.me();
    const guestProj = (await alice.json('POST', '/api/projects', { json: { vehicleSlug: (await alice.json('GET', '/api/vehicles')).data.vehicles[0].slug } })).data.project;
    const loginRes = await oauthLogin(alice, d, 'discord', 'd-alice'); assert.equal(loginRes.status, 302); assert.match(loginRes.headers.get('location'), /^\/projects\?claimGuest=1/);
    assert.ok(!JSON.stringify(loginRes.headers).includes('tok-')); const me = await alice.me();
    assert.equal(me.user.isGuest, false); assert.equal(me.identities[0].provider, 'discord'); assert.equal(me.identities[0].providerUserId, 'disc-111'); assert.match(me.identities[0].avatar, /cdn\.discordapp\.com\/avatars\/disc-111\/abc/);
    assert.equal(me.pendingGuestProjects, 1);
    const moved = await alice.json('POST', '/api/auth/transfer-guest'); assert.equal(moved.data.moved, 1);
    assert.equal((await alice.json('GET', `/api/projects/${guestProj.id}`)).status, 200);
    // replaying an already-used state/code fails
    const replayClient = new Client(base); await replayClient.me();
    const r1 = await replayClient.req('GET', '/auth/discord/login'); const u1 = new URL(r1.headers.get('location')); const code = d.issue('d-alice', u1.searchParams.get('code_challenge'));
    assert.equal((await replayClient.req('GET', `/auth/discord/callback?code=${code}&state=${u1.searchParams.get('state')}`)).status, 302);
    assert.equal((await replayClient.req('GET', `/auth/discord/callback?code=${code}&state=${u1.searchParams.get('state')}`)).status, 400, 'state is single use');
    // wrong PKCE verifier is refused by the provider -> sign-in fails
    const pk = new Client(base); await pk.me(); const r2 = await pk.req('GET', '/auth/discord/login'); const u2 = new URL(r2.headers.get('location'));
    const wrongCode = d.issue('d-alice', crypto.createHash('sha256').update('other-verifier').digest('base64url'));
    assert.equal((await pk.req('GET', `/auth/discord/callback?code=${wrongCode}&state=${u2.searchParams.get('state')}`)).status, 502);
    // linking: Roblox account with the SAME username is NOT auto-merged
    const linkRes = await oauthLogin(alice, rb, 'roblox', 'r-alice', { mode: 'link' }); assert.equal(linkRes.status, 302); assert.match(linkRes.headers.get('location'), /linked=roblox/);
    const me2 = await alice.me(); assert.deepEqual(me2.identities.map((i) => i.provider).sort(), ['discord', 'roblox']);
    // Roblox identity of alice can't be attached to Bob (duplicate detection) and signing in with it lands in Alice's account
    const bob = new Client(base); await bob.guest(); await oauthLogin(bob, d, 'discord', 'd-bob'); const bobMe = await bob.me(); assert.notEqual(bobMe.user.id, me2.user.id);
    const dup = await oauthLogin(bob, rb, 'roblox', 'r-alice', { mode: 'link' }); assert.equal(dup.status, 409);
    assert.equal((await bob.me()).identities.length, 1);
    const viaRoblox = new Client(base); await viaRoblox.me(); await oauthLogin(viaRoblox, rb, 'roblox', 'r-alice'); assert.equal((await viaRoblox.me()).user.id, me2.user.id, 'Roblox login reaches the same linked account');
    // Roblox profile fields
    assert.equal(me2.identities.find((i) => i.provider === 'roblox').displayName, 'Alice R');
    // a different Roblox account can't be attached while one is already linked
    assert.equal((await oauthLogin(alice, rb, 'roblox', 'r-bob', { mode: 'link' })).status, 409);
    // disconnect rules + primary
    assert.equal((await alice.json('POST', '/api/auth/primary', { json: { provider: 'roblox' } })).status, 200);
    assert.equal((await alice.json('POST', '/api/auth/unlink/roblox')).status, 200); assert.equal((await alice.me()).user.primaryProvider, 'discord');
    assert.equal((await alice.json('POST', '/api/auth/unlink/discord')).status, 400, 'cannot remove the last sign-in method');
    // logout invalidates the session server side
    const raw = { ...alice.cookies }; await alice.json('POST', '/api/auth/logout'); const ghost = new Client(base); ghost.cookies = raw; assert.equal((await ghost.me()).user, null);
    // admin bootstrap + server-side permission checks
    const admin = new Client(base); await admin.me(); await oauthLogin(admin, d, 'discord', 'd-admin'); const am = await admin.me(); assert.equal(am.user.role, 'admin'); assert.ok(am.permissions.includes('sync.run'));
    assert.equal((await admin.json('GET', '/api/admin/overview')).status, 200);
    for (const u of ['/api/admin/overview', '/api/admin/sync', '/api/admin/users', '/api/admin/reports', '/api/admin/system', '/api/admin/vehicles']) {
      assert.equal((await bob.json('GET', u)).status, 403, `${u} blocked for normal user`);
      const anon = new Client(base); await anon.guest(); assert.equal((await anon.json('GET', u)).status, 401, `${u} blocked for guest`);
    }
    assert.equal((await bob.json('POST', '/api/admin/sync/run')).status, 403);
    assert.equal((await bob.json('PATCH', `/api/admin/users/${am.user.id}`, { json: { role: 'user' } })).status, 403);
  } finally { d.server.close(); rb.server.close(); }
});

test('OAuth refuses to start when credentials are missing', async () => {
  const saved = config.oauth.roblox.clientSecret; config.oauth.roblox.clientSecret = '';
  try { const c = new Client(base); await c.me(); const r = await c.req('GET', '/auth/roblox/login'); assert.equal(r.status, 503); assert.match(await r.text(), /not configured/); } finally { config.oauth.roblox.clientSecret = saved; }
});

// ------------------------------------------------------------------ community
test('community: publish, like, favourite, comment, remix, report, moderation', async () => {
  const d = await mockProvider('discord');
  d.profiles['d-pub'] = { id: 'disc-900', username: 'publisher', global_name: 'Publisher' }; d.profiles['d-fan'] = { id: 'disc-901', username: 'fan', global_name: 'Fan' }; d.profiles['d-admin2'] = { id: 'admin-discord-1', username: 'boss', global_name: 'Boss' };
  try {
    const pub = new Client(base); await pub.me(); await oauthLogin(pub, d, 'discord', 'd-pub'); await pub.me();
    const sedan = (await pub.json('GET', '/api/vehicles')).data.vehicles.find((v) => v.name.startsWith('Test Fixture A'));
    const proj = (await pub.json('POST', '/api/projects', { json: { vehicleSlug: sedan.slug, name: 'Metro Blue' } })).data.project;
    assert.equal((await pub.json('POST', '/api/community/designs', { json: { projectId: proj.id, title: 'Empty one' } })).status, 400, 'must contain artwork');
    const data = proj.data; data.sections['left-1'].canvas.objects.push({ type: 'rect', left: 0, top: 0, width: 50, height: 50, fill: '#00f' });
    await pub.json('PUT', `/api/projects/${proj.id}`, { json: { data, rev: proj.rev } });
    const thumb = dataUrl(await png(320, 160));
    const design = (await pub.json('POST', '/api/community/designs', { json: { projectId: proj.id, title: 'Metro Blue Patrol', category: 'Police', department: 'Metro PD', thumbnail: thumb } })).data.design;
    assert.equal(design.author.username, 'publisher'); assert.ok(design.thumbnailUrl);
    assert.equal((await pub.req('GET', design.thumbnailUrl)).status, 200);
    const fan = new Client(base); await fan.me(); await oauthLogin(fan, d, 'discord', 'd-fan'); await fan.me();
    const listed = (await fan.json('GET', '/api/community/designs?q=metro&category=Police')).data; assert.equal(listed.total, 1);
    assert.equal((await fan.json('GET', `/api/community/designs?vehicle=${sedan.slug}`)).data.total, 1);
    const l1 = (await fan.json('POST', `/api/community/designs/${design.id}/like`)).data; assert.equal(l1.likeCount, 1);
    assert.equal((await fan.json('POST', `/api/community/designs/${design.id}/like`)).data.likeCount, 0, 'like toggles');
    assert.equal((await fan.json('POST', '/api/favourites', { json: { type: 'design', id: design.id } })).data.favourited, true);
    assert.equal((await fan.json('GET', '/api/community/designs?favourites=1')).data.total, 1);
    assert.equal((await fan.json('POST', `/api/community/designs/${design.id}/comments`, { json: { body: 'Nice <b>work</b>' } })).status, 201);
    assert.equal((await fan.json('GET', `/api/community/designs/${design.id}/comments`)).data.comments.length, 1);
    const guest = new Client(base); await guest.guest(); assert.equal((await guest.json('POST', `/api/community/designs/${design.id}/like`)).status, 403);
    const remix = await guest.json('POST', `/api/community/designs/${design.id}/remix`); assert.equal(remix.status, 201);
    const rp = (await guest.json('GET', `/api/projects/${remix.data.projectId}`)).data.project; assert.equal(rp.data.sections['left-1'].canvas.objects.length, 1); assert.equal(rp.visibility, 'private');
    // snapshot is immutable: editing the original project doesn't change the published copy until republished
    data.sections['left-1'].canvas.objects.push({ type: 'rect', left: 5, top: 5, width: 5, height: 5, fill: '#fff' }); await pub.json('PUT', `/api/projects/${proj.id}`, { json: { data } });
    assert.equal((await fan.json('GET', `/api/community/designs/${design.id}`)).data.design.data.sections['left-1'].canvas.objects.length, 1);
    // reporting and moderation
    assert.equal((await fan.json('POST', '/api/reports', { json: { targetType: 'design', targetId: design.id, reason: 'Spam' } })).status, 201);
    const admin = new Client(base); await admin.me(); await oauthLogin(admin, d, 'discord', 'd-admin2'); await admin.me();
    const reports = (await admin.json('GET', '/api/admin/reports')).data.reports; assert.equal(reports.length >= 1, true);
    assert.equal((await fan.json('GET', '/api/admin/reports')).status, 403);
    const rep = reports.find((r) => r.targetType === 'design'); assert.equal((await admin.json('POST', `/api/admin/reports/${rep.id}/resolve`, { json: { action: 'remove' } })).status, 200);
    assert.equal((await fan.json('GET', `/api/community/designs/${design.id}`)).status, 404, 'removed design hidden');
    assert.equal((await fan.json('GET', '/api/community/designs')).data.total, 0);
    // profile visibility
    assert.equal((await fan.json('GET', '/api/users/publisher')).data.profile.username, 'publisher');
    await pub.json('PATCH', '/api/profile', { json: { profileVisibility: 'private' } }); assert.equal((await fan.json('GET', '/api/users/publisher')).data.profile.private, true);
  } finally { d.server.close(); }
});

// ------------------------------------------------------------------ template sync engine
const mkInbox = async (root, vehicle, cat, files) => { const dir = path.join(root, cat, vehicle); fs.mkdirSync(dir, { recursive: true }); for (const [n, w, h, color] of files) fs.writeFileSync(path.join(dir, n), await png(w, h, color)); };

test('sync engine (local inbox): new, unchanged, modified, removed, invalid, empty - with version preservation', async () => {
  const inbox = fs.mkdtempSync(path.join(dataDir, 'inbox-')); const eng = new SyncEngine(() => localAdapter(inbox));
  const before = db.get('SELECT COUNT(*) c FROM vehicles').c;
  let r = await eng.run({ trigger: 'test' }); assert.equal(r.status, 'success'); assert.match(r.summary.note, /empty/i);
  await mkInbox(inbox, 'Test Cruiser', 'Police', [['Left 1.png', 800, 400, { r: 255, g: 255, b: 255, alpha: 1 }], ['Right 1.png', 800, 400, { r: 255, g: 255, b: 255, alpha: 1 }], ['Top 2.png', 600, 300, { r: 255, g: 255, b: 255, alpha: 1 }]]);
  fs.writeFileSync(path.join(inbox, 'Police', 'Test Cruiser', 'Broken.png'), Buffer.from('this is not a png'));
  r = await eng.run({ trigger: 'test' });
  assert.equal(r.status, 'partial', 'invalid file is reported, not hidden'); assert.deepEqual(r.summary.newVehicles, ['Test Cruiser']); assert.equal(r.summary.newTemplates, 3); assert.equal(r.summary.failedDownloads, 1);
  const veh = db.get("SELECT * FROM vehicles WHERE name = 'Test Cruiser'"); assert.equal(veh.status, 'active'); assert.equal(veh.category, 'Police'); assert.ok(veh.preview_path); assert.ok(fs.existsSync(path.join(dataDir, veh.preview_path)));
  const tpls = db.all('SELECT t.*, tv.width, tv.height FROM vehicle_templates t JOIN template_versions tv ON tv.id = t.current_version_id WHERE t.vehicle_id = ?', veh.id);
  assert.deepEqual(tpls.map((t) => t.role).sort(), ['left', 'right', 'top']); assert.equal(tpls.find((t) => t.role === 'top').width, 600);
  assert.equal(db.get('SELECT COUNT(*) c FROM vehicles').c, before + 1);
  // an existing project on this vehicle
  const c = new Client(base); await c.guest(); const proj = (await c.json('POST', '/api/projects', { json: { vehicleSlug: veh.slug } })).data.project; assert.equal(Object.keys(proj.data.sections).length, 3);
  // second run: nothing downloaded again
  fs.rmSync(path.join(inbox, 'Police', 'Test Cruiser', 'Broken.png'));
  r = await eng.run({ trigger: 'test' }); assert.equal(r.status, 'success'); assert.equal(r.summary.unchanged, 3); assert.equal(r.summary.newTemplates + r.summary.updatedTemplates, 0);
  // modified template (new size) -> version 2, v1 kept, project flagged
  await new Promise((res) => setTimeout(res, 30)); fs.writeFileSync(path.join(inbox, 'Police', 'Test Cruiser', 'Left 1.png'), await png(1000, 500, { r: 250, g: 250, b: 250, alpha: 1 }));
  r = await eng.run({ trigger: 'test' }); assert.equal(r.summary.updatedTemplates, 1);
  const left = tpls.find((t) => t.role === 'left'); const vers = db.all('SELECT * FROM template_versions WHERE template_id = ? ORDER BY version', left.id);
  assert.equal(vers.length, 2); assert.equal(vers[0].is_current, 0); assert.equal(vers[1].is_current, 1); assert.ok(fs.existsSync(path.join(dataDir, vers[0].file_path)), 'previous version file preserved'); assert.equal(vers[1].width, 1000);
  const reopened = (await c.json('GET', `/api/projects/${proj.id}`)).data.project; assert.equal(reopened.templateStatus.find((s) => s.key === 'left-1').outdated, true); assert.equal(reopened.data.sections['left-1'].width, 800, 'project still on its original template');
  assert.equal((await c.req('GET', `/api/template-versions/${vers[0].id}/image`)).status, 200, 'old version still servable');
  // safe update: backup made, artwork scaled
  reopened.data.sections['left-1'].canvas.objects.push({ type: 'rect', left: 100, top: 100, width: 100, height: 50, scaleX: 1, scaleY: 1, fill: '#f00' }); await c.json('PUT', `/api/projects/${proj.id}`, { json: { data: reopened.data, rev: reopened.rev } });
  const up = (await c.json('POST', `/api/projects/${proj.id}/update-templates`)).data; assert.equal(up.updatedSections, 1); assert.ok(up.backupProjectId);
  const o = up.project.data.sections['left-1']; assert.equal(o.width, 1000); assert.equal(o.canvas.objects[0].left, 125); assert.equal(up.project.templateStatus.every((s) => !s.outdated), true);
  assert.equal(JSON.parse(db.get('SELECT data FROM projects WHERE public_id = ?', up.backupProjectId).data).sections['left-1'].width, 800, 'backup holds the pre-update state');
  // removed file -> marked removed, never deleted
  fs.rmSync(path.join(inbox, 'Police', 'Test Cruiser', 'Right 1.png'));
  r = await eng.run({ trigger: 'test' }); assert.equal(r.summary.removedTemplates, 1);
  const right = db.get("SELECT * FROM vehicle_templates WHERE vehicle_id = ? AND role = 'right'", veh.id); assert.equal(right.status, 'removed'); assert.ok(db.get('SELECT 1 FROM template_versions WHERE template_id = ?', right.id));
  const detail = (await c.json('GET', `/api/vehicles/${veh.slug}`)).data.vehicle; assert.equal(detail.sections.some((s) => s.role === 'right'), false, 'unavailable in the library');
  assert.equal((await c.json('GET', `/api/projects/${proj.id}`)).data.project.templateStatus.find((s) => s.key === 'right-1').removed, true, 'old projects see it as removed, still open');
  // the whole vehicle disappearing -> removed, not deleted
  fs.rmSync(path.join(inbox, 'Police'), { recursive: true }); await mkInbox(inbox, 'Other Car', 'Police', [['Left 1.png', 400, 200, { r: 9, g: 9, b: 9, alpha: 1 }]]);
  r = await eng.run({ trigger: 'test' }); assert.deepEqual(r.summary.removedVehicles, ['Test Cruiser']); assert.equal(db.get("SELECT status FROM vehicles WHERE name = 'Test Cruiser'").status, 'removed');
  assert.equal((await c.json('GET', `/api/projects/${proj.id}`)).status, 200);
  const st = eng.status(); assert.equal(st.running, false); assert.ok(st.lastSuccessfulRun); assert.ok(db.get('SELECT COUNT(*) c FROM sync_runs').c >= 6);
});

test('sync engine (Google Drive API adapter) against a mock Drive: listing, md5 change detection, access-denied honesty', async () => {
  const state = { denied: false, downloads: 0 }; const files = {};
  const addFile = async (id, name, parent, w, h, color) => { const buf = await png(w, h, color); files[id] = { id, name, parent, mimeType: 'image/png', modifiedTime: '2026-01-01T00:00:00Z', buf, md5Checksum: crypto.createHash('md5').update(buf).digest('hex'), size: String(buf.length) }; };
  const folder = (id, name, parent) => { files[id] = { id, name, parent, mimeType: 'application/vnd.google-apps.folder' }; };
  folder('ROOT', 'ERLC Templates', null); folder('F1', 'Sedans', 'ROOT'); folder('F2', 'Drive Cruiser', 'F1'); folder('F3', 'Drive Truck', 'ROOT');
  await addFile('a1', 'Left 1.png', 'F2', 640, 320, { r: 1, g: 2, b: 3, alpha: 1 }); await addFile('a2', 'Right 1.png', 'F2', 640, 320, { r: 4, g: 5, b: 6, alpha: 1 }); await addFile('b1', 'Back.png', 'F3', 300, 300, { r: 7, g: 8, b: 9, alpha: 1 });
  const srv = await listen(async (req, res) => {
    const u = new URL(req.url, 'http://x'); assert.equal(u.searchParams.get('key'), 'KEY');
    if (state.denied) { res.statusCode = 403; res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ error: { message: 'The caller does not have permission' } })); }
    const m = u.pathname.match(/^\/drive\/v3\/files\/?([^/]*)$/);
    if (!m) { res.statusCode = 404; return res.end(); }
    if (!m[1]) { const q = u.searchParams.get('q'); const parent = /'([^']+)' in parents/.exec(q)[1]; res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ files: Object.values(files).filter((f) => f.parent === parent).map(({ buf, parent: p, ...f }) => f) })); }
    const f = files[m[1]]; if (!f) { res.statusCode = 404; return res.end('{}'); }
    if (u.searchParams.get('alt') === 'media') { state.downloads++; res.setHeader('Content-Type', 'image/png'); return res.end(f.buf); }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ id: f.id, name: f.name }));
  });
  try {
    const apiBase = `http://127.0.0.1:${srv.address().port}/drive/v3`; const eng = new SyncEngine(() => driveAdapter({ apiBase, apiKey: 'KEY', rootFolderId: 'ROOT' }));
    assert.equal((await driveAdapter({ apiBase, apiKey: 'KEY', rootFolderId: 'ROOT' }).probe()).ok, true);
    let r = await eng.run({ trigger: 'test' }); assert.equal(r.status, 'success', r.error); assert.deepEqual(r.summary.newVehicles.sort(), ['Drive Cruiser', 'Drive Truck']); assert.equal(state.downloads, 3);
    assert.equal(db.get("SELECT category FROM vehicles WHERE name = 'Drive Cruiser'").category, 'Sedans');
    r = await eng.run({ trigger: 'test' }); assert.equal(state.downloads, 3, 'unchanged files are not downloaded again'); assert.equal(r.summary.unchanged, 3);
    await addFile('a1', 'Left 1.png', 'F2', 700, 350, { r: 90, g: 2, b: 3, alpha: 1 }); r = await eng.run({ trigger: 'test' }); assert.equal(r.summary.updatedTemplates, 1); assert.equal(state.downloads, 4, 'only the changed file was downloaded');
    // new vehicle added to the "official" folder appears automatically, no redeploy
    folder('F4', 'Brand New SUV', 'ROOT'); await addFile('n1', 'Left 1.png', 'F4', 500, 250, { r: 5, g: 5, b: 5, alpha: 1 }); await addFile('n2', 'Top 1.png', 'F4', 500, 500, { r: 5, g: 5, b: 5, alpha: 1 });
    r = await eng.run({ trigger: 'test' }); assert.deepEqual(r.summary.newVehicles, ['Brand New SUV']); assert.equal(db.get("SELECT status FROM vehicles WHERE name = 'Brand New SUV'").status, 'active');
    // permission failure is reported as FAILED, nothing marked removed, no fake success
    state.denied = true; r = await eng.run({ trigger: 'test' }); assert.equal(r.status, 'failed'); assert.match(r.error, /refused access/i); assert.equal(db.get("SELECT status FROM vehicles WHERE name = 'Drive Cruiser'").status, 'active');
    assert.equal(eng.status().lastRun.status, 'failed'); assert.equal(eng.status().lastSuccessfulRun.status === 'failed', false);
  } finally { srv.close(); }
  // unconfigured source never claims success
  const none = new SyncEngine(() => driveAdapter({ apiBase: 'http://127.0.0.1:1', apiKey: '', rootFolderId: '' })); const r2 = await none.run({ trigger: 'test' }); assert.equal(r2.status, 'failed'); assert.match(r2.error, /configured/i);
});

test('admin: manual import fallback, approval flow and sync endpoints', async () => {
  const d = await mockProvider('discord'); d.profiles['d-admin3'] = { id: 'admin-discord-1', username: 'boss', global_name: 'Boss' };
  try {
    const admin = new Client(base); await admin.me(); await oauthLogin(admin, d, 'discord', 'd-admin3'); await admin.me();
    const up = await admin.json('POST', '/api/admin/templates/upload?vehicle=Manual%20Van&category=Vans&filename=Left%201.png', { body: await png(512, 256), headers: { 'Content-Type': 'application/octet-stream' } }); assert.equal(up.status, 201, JSON.stringify(up.data));
    assert.equal((await admin.json('POST', '/api/admin/templates/upload?vehicle=Manual%20Van&filename=bad.png', { body: Buffer.from('nope'), headers: { 'Content-Type': 'application/octet-stream' } })).status, 400);
    const veh = db.get("SELECT * FROM vehicles WHERE name = 'Manual Van'"); assert.equal(veh.status, 'pending', 'manual imports wait for approval');
    const pub = new Client(base); await pub.guest(); assert.equal((await pub.json('GET', '/api/vehicles')).data.vehicles.some((v) => v.name === 'Manual Van'), false);
    assert.equal((await admin.json('PATCH', `/api/admin/vehicles/${veh.id}`, { json: { status: 'active' } })).status, 200);
    assert.equal((await pub.json('GET', '/api/vehicles')).data.vehicles.some((v) => v.name === 'Manual Van'), true);
    const s = (await admin.json('GET', '/api/admin/sync')).data; assert.ok(s.status.totals.vehicles >= 1); assert.equal(s.status.intervalHours, 6);
    assert.equal((await admin.json('GET', '/api/admin/sync/probe')).status, 200);
    const sys = (await admin.json('GET', '/api/admin/system')).data; assert.equal(sys.database.ok, true); assert.ok(sys.storage.templatesBytes > 0);
    assert.equal((await admin.json('GET', '/api/admin/overview')).data.vehicles >= 3, true);
  } finally { d.server.close(); }
});

test('rate limiting and body limits', async () => {
  const c = new Client(base); await c.me();
  const big = await c.req('POST', '/api/auth/guest', { body: Buffer.alloc(3 * 1024 * 1024), headers: { 'Content-Type': 'application/json' } });
  assert.ok([200, 413].includes(big.status));
  let limited = 0; for (let i = 0; i < 45; i++) { const r = await c.req('GET', '/auth/discord/login'); if (r.status === 429) limited++; }
  assert.ok(limited > 0, 'auth endpoints are rate limited');
});

test('3D models: pulled from the vehicle folder by sync, served and listed; invalid files refused', async () => {
  const inbox = fs.mkdtempSync(path.join(dataDir, 'inbox-glb-')); const eng = new SyncEngine(() => localAdapter(inbox));
  await mkInbox(inbox, 'Glb Test Car', 'Police', [['Left 1.png', 600, 300, { r: 255, g: 255, b: 255, alpha: 1 }]]);
  const glb = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(40, 1)]);
  fs.writeFileSync(path.join(inbox, 'Police', 'Glb Test Car', 'car.glb'), glb);
  const r = await eng.run({ trigger: 'test' }); assert.equal(r.status, 'success'); assert.equal(r.summary.modelsPulled, 1);
  const veh = db.get("SELECT * FROM vehicles WHERE name = 'Glb Test Car'"); assert.ok(veh.model_key, 'vehicle linked to its model');
  const c = new Client(base);
  const reg = (await c.json('GET', '/api/models/registry')).data.models; assert.ok(reg[veh.model_key] && reg[veh.model_key].glb.endsWith('.glb'));
  const f = await c.req('GET', `/api/models/${veh.model_key}.glb`); assert.equal(f.status, 200); assert.equal(Buffer.from(await f.arrayBuffer()).slice(0, 4).toString(), 'glTF');
  assert.equal((await c.req('GET', '/api/models/nope.glb')).status, 404);
  assert.equal((await c.req('GET', '/api/models/..%2f..%2fconfig.js')).status, 404, 'no traversal through the model route');
  const again = await eng.run({ trigger: 'test' }); assert.equal(again.summary.modelsPulled, 0, 'unchanged model is not re-downloaded');
  const models = require('./models'); assert.throws(() => models.save('x-test', Buffer.from('not a glb at all, sorry!!')), /glb/i);
});
