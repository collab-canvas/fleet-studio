'use strict';
const crypto = require('crypto');
const { HttpError } = require('./router');
const config = require('./config');

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://cdn.discordapp.com https://tr.rbxcdn.com https://*.rbxcdn.com",
  "connect-src 'self' https://cdn.jsdelivr.net",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (config.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  next();
}

const buckets = new Map();
/** Test hook: clears all rate-limit counters. */
const resetRateLimits = () => buckets.clear();
/** In-memory sliding-window limiter keyed by IP + bucket name. */
const ASSET_GET = /^\/api\/(vehicles\/[^/]+\/preview|template-versions\/\d+\/(image|thumb)|models\/[^/]+|uploads\/[^/]+|thumbs\/[^/]+)$/;
function rateLimit(name, { windowMs, max }) {
  return (req, res, next) => {
    // Image and model downloads are cacheable and requested in bursts (a vehicle grid loads dozens at once):
    // counting them made liveries fail to load with HTTP 429 once a page had been opened a few times.
    if (req.method === 'GET' && ASSET_GET.test(req.path || '')) return next();
    const key = `${name}:${req.ip}`;
    const t = Date.now();
    let b = buckets.get(key);
    if (!b || t - b.start > windowMs) { b = { start: t, n: 0 }; buckets.set(key, b); }
    b.n++;
    res.setHeader('X-RateLimit-Limit', max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, max - b.n));
    if (b.n > max) {
      res.setHeader('Retry-After', Math.ceil((b.start + windowMs - t) / 1000));
      return next(new HttpError(429, 'Too many requests, please slow down.'));
    }
    next();
  };
}
setInterval(() => { const t = Date.now(); for (const [k, b] of buckets) if (t - b.start > 3600000) buckets.delete(k); }, 600000).unref();

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Same-origin check + per-session CSRF token (header X-CSRF-Token). Applied to all unsafe /api requests with a session. */
function csrfProtection(req, res, next) {
  if (!UNSAFE.has(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    let ok = false;
    try { ok = new URL(origin).host === new URL(config.baseUrl).host || new URL(origin).host === req.headers.host; } catch { ok = false; }
    if (!ok) return next(new HttpError(403, 'Cross-origin request rejected'));
  }
  if (req.csrfExempt) return next();
  if (!req.session) return next(); // unauthenticated routes enforce auth themselves
  const sent = String(req.headers['x-csrf-token'] || '');
  const want = req.session.csrf_token;
  const a = Buffer.from(sent); const b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return next(new HttpError(403, 'Invalid CSRF token'));
  next();
}

const token = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const publicId = () => crypto.randomBytes(9).toString('base64url');

module.exports = { resetRateLimits, securityHeaders, rateLimit, csrfProtection, token, sha256, publicId };
