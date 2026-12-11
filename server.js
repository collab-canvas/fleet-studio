'use strict';
const path = require('path');
const fs = require('fs');
const config = require('./config');
const { migrate } = require('./migrate');
const dbm = require('./db');
const logger = require('./logger');
const { App, HttpError, sendFile } = require('./router');
const { securityHeaders, csrfProtection, rateLimit } = require('./security');

function build() {
  migrate((m) => logger.info(m));
  logger.attachDb(dbm);
  const app = new App();
  app.trustProxy = config.trustProxy;

  const sessions = require('./sessions');
  const { SyncEngine } = require('./sync');
  const sync = new SyncEngine();

  app.use(securityHeaders);
  app.use(sessions.sessionMiddleware);
  app.use('/api', rateLimit('api', { windowMs: 60000, max: 600 }));
  app.use('/api', csrfProtection);
  app.use('/auth', csrfProtection);

  require('./auth-routes').register(app);
  require('./templates-routes').register(app);
  require('./projects-routes').register(app);
  require('./editor-routes').register(app);
  require('./community-routes').register(app);
  require('./admin-routes').register(app, { sync });

  app.get('/api/health', (req, res) => { dbm.get('SELECT 1'); res.json({ ok: true, time: new Date().toISOString() }); });
  app.get('/api/config', (req, res) => res.json({ name: 'FleetStudio', tagline: 'Your fleet. Your design.', free: true, baseUrl: config.baseUrl }));

  // ---- static pages: every UI route serves the app shell for its page
  const PAGES = {
    '/': 'index.html', '/signin': 'signin.html', '/vehicles': 'vehicles.html', '/projects': 'projects.html', '/presets': 'presets.html',
    '/community': 'community.html', '/design': 'design.html', '/account': 'account.html', '/admin': 'admin.html', '/editor': 'editor.html',
    '/help': 'help.html', '/profile': 'profile.html', '/privacy': 'help.html',
  };
  for (const [route, file] of Object.entries(PAGES)) app.get(route, (req, res) => { if (!res.sendFile(path.join(config.publicDir, file))) res.status(404).send('Page missing'); });
  for (const [route, file] of [['/design/:id', 'design.html'], ['/u/:username', 'profile.html'], ['/editor/:pid', 'editor.html'], ['/help/:topic', 'help.html']]) {
    app.get(route, (req, res) => { res.sendFile(path.join(config.publicDir, file)); });
  }

  // ---- static assets (flat root: only whitelisted browser files are served, never server code, .env, or data/)
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) return next();
    const rel = decodeURIComponent(req.path).replace(/^\/+/, '');
    if (rel.includes('/') || rel.includes('\\') || !config.isPublicFile(rel)) return next();
    const abs = path.join(config.publicDir, rel);
    if (sendFile(req, res, abs)) return;
    next();
  });

  app.onError((err, req, res) => {
    const status = err.status || 500;
    if (status >= 500) logger.error('request failed', err, req.path);
    if (res.headersSent) { res.destroy(); return true; }
    const payload = { error: status >= 500 ? 'Something went wrong on our side.' : err.message };
    if (err.extra) Object.assign(payload, err.extra);
    res.status(status).json(payload);
    return true;
  });
  return { app, sync };
}

async function main() {
  const { app, sync } = build();
  try { const n = require('./seed-presets').seedPresets(); if (n) logger.info(`seeded ${n} built-in presets`); } catch (e) { logger.error('preset seed failed', e); }
  try {
    const { get } = require('./db'); const { parseFolderIds } = require('./sources');
    const n = get("SELECT COUNT(*) c FROM vehicles WHERE status = 'active'").c;
    logger.info(`Data folder: ${config.dataDir}  (${n} active vehicles in the database)`);
    const drive = !!config.sync.googleApiKey && parseFolderIds(config.sync.driveFolderId).length > 0;
    logger.info(`Template source: ${config.sync.source === 'local' ? 'local inbox' : drive ? 'Google Drive (auto-pull every ' + config.sync.intervalMs / 3600000 + 'h)' : 'local inbox (Google Drive is OFF: GOOGLE_API_KEY is missing)'}`);
    if (!drive && config.sync.source !== 'local') logger.warn('Add GOOGLE_API_KEY to .env to turn on the Drive auto-pull (see SETUP.md section 4)');
  } catch (e) { logger.error('startup diagnostics failed', e); }
  sync.start();
  setInterval(() => { try { require('./sessions').cleanupExpired(); } catch (e) { logger.error('cleanup failed', e); } }, 3600000).unref();
  const server = app.listen(config.port, () => logger.info(`FleetStudio listening on ${config.baseUrl} (port ${config.port})`));
  const shutdown = () => { sync.stop(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
  process.on('unhandledRejection', (e) => logger.error('unhandledRejection', e));
}

if (require.main === module) main();
module.exports = { build };
