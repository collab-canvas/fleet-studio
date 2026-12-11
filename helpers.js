const sharp = require('sharp');
'use strict';
const os = require('os');
const fs = require('fs');
const path = require('path');

/** Must run before anything requires config. */
function setupEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleetstudio-test-'));
  Object.assign(process.env, {
    NODE_ENV: 'test', DATA_DIR: dir, SYNC_ON_START: '0', TEMPLATE_SOURCE: 'local', BASE_URL: 'http://localhost:0',
    DISCORD_CLIENT_ID: 'test-discord', DISCORD_CLIENT_SECRET: 'secret-d', ROBLOX_CLIENT_ID: 'test-roblox', ROBLOX_CLIENT_SECRET: 'secret-r',
    ADMIN_DISCORD_IDS: 'admin-discord-1',
  });
  return dir;
}

/** TEST-ONLY synthetic fixtures (temp database). The shipped app never creates fake vehicles. */
function guideSvg(w, h, label, shape) {
  const m = Math.round(Math.min(w, h) * 0.06);
  const shapes = {
    side: `<path d="M${m},${h * 0.62} L${w * 0.14},${h * 0.62} L${w * 0.24},${h * 0.3} L${w * 0.62},${h * 0.3} L${w * 0.8},${h * 0.5} L${w - m},${h * 0.56} L${w - m},${h * 0.8} L${m},${h * 0.8} Z" />`,
    end: `<rect x="${w * 0.12}" y="${h * 0.18}" width="${w * 0.76}" height="${h * 0.64}" rx="${h * 0.08}" />`,
    top: `<rect x="${w * 0.06}" y="${h * 0.2}" width="${w * 0.88}" height="${h * 0.6}" rx="${h * 0.12}" />`,
  };
  const fs = Math.max(14, Math.round(Math.min(w, h) * 0.045));
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <g fill="none" stroke="#2dd4bf" stroke-width="${Math.max(2, Math.round(w / 400))}" stroke-dasharray="${Math.round(w / 60)} ${Math.round(w / 90)}" opacity="0.9">${shapes[shape]}</g>
    <g stroke="#2dd4bf" stroke-width="1" opacity="0.35"><line x1="${w / 2}" y1="0" x2="${w / 2}" y2="${h}"/><line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}"/></g>
    <rect x="0" y="0" width="${w}" height="${h}" fill="none" stroke="#2dd4bf" stroke-width="2" opacity="0.5"/>
    <text x="${w / 2}" y="${h - m * 0.8}" text-anchor="middle" font-family="sans-serif" font-size="${fs}" fill="#2dd4bf" opacity="0.9">${label}</text>
  </svg>`);
}

const FIXTURES = [
  {
    name: 'Test Fixture A', category: 'Test Fixtures',
    files: [['Left 1', 1200, 600, 'side'], ['Right 1', 1200, 600, 'side'], ['Front 1', 800, 500, 'end'], ['Back 1', 800, 500, 'end'], ['Top 1', 1200, 700, 'top']],
  },
  {
    name: 'Test Fixture B', category: 'Test Fixtures',
    files: [['Left 1', 1400, 600, 'side'], ['Left 2', 700, 600, 'side'], ['Right 1', 1400, 600, 'side'], ['Right 2', 700, 600, 'side'], ['Back 1', 800, 600, 'end']],
  },
];

async function seedTestFixtures() {
  const { get } = require('./db'); const store = require('./store');
  if (get('SELECT 1 FROM vehicles LIMIT 1')) return false;
  for (const d of FIXTURES) {
    const { vehicle } = store.upsertVehicle({ sourceKey: `demo:${d.name}`, sourceType: 'manual', name: d.name, category: d.category, isDemo: 1 });
    for (const [label, w, h, shape] of d.files) {
      const buf = await sharp(guideSvg(w, h, `TEST FIXTURE ${label.toUpperCase()}`, shape)).png().toBuffer();
      await store.upsertTemplateFile({ vehicleId: vehicle.id, sourceFileId: `manual:${label}.png`, filename: `${label}.png`, buffer: buf });
    }
    await store.finalizeVehicle(vehicle.id);
  }
  return true;
}


class Client {
  constructor(base) { this.base = base; this.cookies = {}; this.csrf = null; }
  async req(method, url, { json, body, headers = {}, redirect = 'manual', csrf = true } = {}) {
    const h = { ...headers };
    const ck = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '); if (ck) h.Cookie = ck;
    if (this.csrf && csrf && method !== 'GET') h['X-CSRF-Token'] = this.csrf;
    let b = body; if (json !== undefined) { h['Content-Type'] = 'application/json'; b = JSON.stringify(json); }
    const r = await fetch(this.base + url, { method, headers: h, body: b, redirect });
    for (const c of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i); const v = kv.slice(i + 1); if (/Max-Age=0/i.test(c) || v === '') delete this.cookies[k]; else this.cookies[k] = v; }
    return r;
  }
  async json(method, url, opts) { const r = await this.req(method, url, opts); let data = null; try { data = await r.json(); } catch { /* none */ } return { status: r.status, data, headers: r.headers }; }
  async me() { const r = await this.json('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
  async guest() { await this.me(); await this.json('POST', '/api/auth/guest'); return this.me(); }
}

module.exports = { setupEnv, Client, seedTestFixtures };
