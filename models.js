'use strict';
/**
 * 3D vehicle models (.glb). Models are NEVER bundled and never faked: a vehicle only gets a 3D view when a real
 * model file exists for it. Sources, in priority order:
 *   1. data/models/<key>.glb        - pulled automatically by the sync engine from the vehicle's Drive/inbox folder,
 *                                     or uploaded by an admin (Admin -> Vehicles -> Upload 3D model)
 *   2. models-registry.json         - optional hand-written entries (key -> { glb, materials }) for externally hosted files
 * Optional sidecar data/models/<key>.json may hold { "materials": { "<section key>": "<material name>" } }.
 * Without an explicit mapping the editor matches GLB material names to template sections by name
 * (e.g. a material called "Left_Body" gets the Left section).
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');

const KEY_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const isGlb = (buf) => Buffer.isBuffer(buf) && buf.length > 12 && buf.slice(0, 4).toString('latin1') === 'glTF';
const fileFor = (key) => path.join(config.dirs.models, `${key}.glb`);
const metaFor = (key) => path.join(config.dirs.models, `${key}.json`);

function readJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }

function registry() {
  const out = {};
  const hand = readJson(path.join(config.root, 'models-registry.json'), {});
  for (const [k, v] of Object.entries(hand || {})) if (v && typeof v.glb === 'string') out[k] = { glb: v.glb, materials: v.materials || null, source: 'registry' };
  let files = []; try { files = fs.readdirSync(config.dirs.models); } catch { /* none */ }
  for (const f of files) {
    if (!f.endsWith('.glb')) continue;
    const key = f.slice(0, -4); if (!KEY_RE.test(key)) continue;
    const meta = readJson(metaFor(key), {});
    out[key] = { glb: `/api/models/${key}.glb`, materials: meta.materials || null, source: meta.source || 'local' };
  }
  return out;
}

function has(key) { return KEY_RE.test(String(key)) && fs.existsSync(fileFor(key)); }

function save(key, buf, meta = {}) {
  if (!KEY_RE.test(key)) throw new Error('Invalid model key');
  if (!isGlb(buf)) throw new Error('Not a valid .glb (binary glTF) file');
  fs.mkdirSync(config.dirs.models, { recursive: true });
  fs.writeFileSync(fileFor(key), buf);
  const old = readJson(metaFor(key), {});
  fs.writeFileSync(metaFor(key), JSON.stringify({ ...old, ...meta, bytes: buf.length, savedAt: new Date().toISOString() }));
}
const meta = (key) => readJson(metaFor(key), {});
const remove = (key) => { for (const f of [fileFor(key), metaFor(key)]) { try { fs.rmSync(f); } catch { /* ignore */ } } };

module.exports = { KEY_RE, isGlb, registry, has, save, meta, remove, fileFor };
