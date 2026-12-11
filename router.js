'use strict';
/**
 * Tiny Express-style HTTP layer on top of node:http.
 * Express could not be installed in the build environment (package installs blocked), so this
 * provides the subset FleetStudio needs: routing with :params, middleware chains, JSON/raw body
 * parsing with size limits, cookies, redirects and conditional static file serving.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8', '.zip': 'application/zip',
};

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

function decorateResponse(res) {
  res.status = (n) => { res.statusCode = n; return res; };
  res.json = (obj) => {
    const body = Buffer.from(JSON.stringify(obj));
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Length', body.length);
    res.end(body);
  };
  res.send = (data, type) => {
    const body = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
    if (type) res.setHeader('Content-Type', type);
    else if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Length', body.length);
    res.end(body);
  };
  res.redirect = (url, code = 302) => { res.statusCode = code; res.setHeader('Location', url); res.end(); };
  res.cookie = (name, value, o = {}) => {
    let c = `${name}=${encodeURIComponent(value)}; Path=${o.path || '/'}`;
    if (o.maxAge !== undefined) c += `; Max-Age=${Math.floor(o.maxAge)}`;
    if (o.httpOnly !== false) c += '; HttpOnly';
    if (o.secure) c += '; Secure';
    c += `; SameSite=${o.sameSite || 'Lax'}`;
    const prev = res.getHeader('Set-Cookie');
    res.setHeader('Set-Cookie', prev ? [].concat(prev, c) : c);
  };
  res.clearCookie = (name, o = {}) => res.cookie(name, '', { ...o, maxAge: 0 });
  res.sendFile = (abs, opts = {}) => sendFile(res.req, res, abs, opts);
}

function sendFile(req, res, abs, opts = {}) {
  let st;
  try { st = fs.statSync(abs); } catch { return false; }
  if (!st.isFile()) return false;
  const ext = path.extname(abs).toLowerCase();
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Content-Type', opts.type || MIME[ext] || 'application/octet-stream');
  res.setHeader('Cache-Control', opts.cacheControl || (ext === '.html' ? 'no-cache' : 'public, max-age=300'));
  if (opts.download) res.setHeader('Content-Disposition', `attachment; filename="${String(opts.download).replace(/[^\w.\- ]/g, '_')}"`);
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; res.end(); return true; }
  res.setHeader('Content-Length', st.size);
  if (req.method === 'HEAD') { res.end(); return true; }
  fs.createReadStream(abs).on('error', () => res.destroy()).pipe(res);
  return true;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (declared && declared > limit) { req.resume(); return reject(new HttpError(413, 'Request body too large')); }
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Request body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** Middleware factories */
const body = {
  json(limit = 1024 * 1024) {
    return async (req, res, next) => {
      try {
        const buf = await readBody(req, limit);
        if (!buf.length) { req.body = {}; return next(); }
        const ct = String(req.headers['content-type'] || '');
        if (!ct.includes('json')) throw new HttpError(415, 'Expected application/json');
        try { req.body = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON'); }
        next();
      } catch (e) { next(e); }
    };
  },
  raw(limit = 10 * 1024 * 1024) {
    return async (req, res, next) => {
      try { req.rawBody = await readBody(req, limit); next(); } catch (e) { next(e); }
    };
  },
};

class App {
  constructor() { this.stack = []; this.errorHandlers = []; }
  use(a, b) {
    if (typeof a === 'function') this.stack.push({ kind: 'use', fns: [a] });
    else this.stack.push({ kind: 'use', prefix: a, fns: [b] });
    return this;
  }
  onError(fn) { this.errorHandlers.push(fn); }
  route(method, p, fns) {
    const keys = [];
    const re = new RegExp('^' + p.replace(/[.+*?^${}()|[\]\\]/g, '\\$&').replace(/\/:([A-Za-z0-9_]+)/g, (m, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
    this.stack.push({ kind: 'route', method, re, keys, fns });
    return this;
  }
  get(p, ...f) { return this.route('GET', p, f); }
  post(p, ...f) { return this.route('POST', p, f); }
  put(p, ...f) { return this.route('PUT', p, f); }
  patch(p, ...f) { return this.route('PATCH', p, f); }
  delete(p, ...f) { return this.route('DELETE', p, f); }

  async handle(req, res) {
    decorateResponse(res); res.req = req;
    const u = new URL(req.url, 'http://x');
    req.path = u.pathname; req.query = Object.fromEntries(u.searchParams);
    req.cookies = parseCookies(req.headers.cookie);
    req.ip = (this.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
    req.params = {}; req.body = req.body || {};
    let i = 0;
    const entries = this.stack;
    const dispatch = async (err) => {
      if (err) return this.fail(err, req, res);
      while (i < entries.length) {
        const e = entries[i++];
        if (e.kind === 'use') {
          if (e.prefix && !(req.path === e.prefix || req.path.startsWith(e.prefix.endsWith('/') ? e.prefix : e.prefix + '/'))) continue;
          return runChain(e.fns, req, res, dispatch);
        }
        if (e.method !== req.method && !(e.method === 'GET' && req.method === 'HEAD')) continue;
        const m = e.re.exec(req.path);
        if (!m) continue;
        req.params = {};
        e.keys.forEach((k, idx) => { try { req.params[k] = decodeURIComponent(m[idx + 1]); } catch { req.params[k] = m[idx + 1]; } });
        return runChain(e.fns, req, res, dispatch);
      }
      res.status(404).json({ error: 'Not found' });
    };
    await dispatch();
  }
  fail(err, req, res) {
    for (const h of this.errorHandlers) { try { if (h(err, req, res) !== false) return; } catch { /* fall through */ } }
    if (res.headersSent) return res.destroy();
    const status = err.status || 500;
    res.status(status).json({ error: status >= 500 ? 'Internal server error' : err.message });
  }
  listen(port, cb) {
    const server = http.createServer((req, res) => { this.handle(req, res).catch((e) => this.fail(e, req, res)); });
    server.requestTimeout = 120000;
    server.headersTimeout = 30000;
    return server.listen(port, cb);
  }
}

function runChain(fns, req, res, done) {
  let idx = 0;
  const next = (err) => {
    if (err) return done(err);
    if (idx >= fns.length) return done();
    const fn = fns[idx++];
    try {
      const r = fn(req, res, next);
      if (r && typeof r.then === 'function') r.catch((e) => done(e));
    } catch (e) { done(e); }
  };
  next();
}

module.exports = { App, HttpError, body, sendFile, MIME, parseCookies };
