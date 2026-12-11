'use strict';
const path = require('path');
const fs = require('fs');

// Minimal .env loader (no dependency). Real environment variables win.
(function loadDotEnv() {
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
})();

const env = process.env;
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));
const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

const root = __dirname;
const port = Number(env.PORT) || 3000;
const baseUrl = (env.BASE_URL || `http://localhost:${port}`).replace(/\/+$/, '');
const dataDir = path.resolve(root, env.DATA_DIR || 'data');

const config = {
  root,
  publicDir: root, // flat layout: pages and assets live in the project root; server.js only serves whitelisted files (isPublicFile)
  isPublicFile: (name) => /^[\w.-]+$/.test(name) && (/\.(html|css|png|svg|ico|webp|glb|gltf)$/.test(name) || /^(common|theme)\.js$/.test(name) || /^page-[\w-]+\.js$/.test(name) || /^editor-(core|export|panels|main|format|preview|tools)\.js$/.test(name) || name === 'models-registry.json'),
  env: env.NODE_ENV || 'development',
  isProd: env.NODE_ENV === 'production',
  port,
  baseUrl,
  cookieSecure: baseUrl.startsWith('https://'),
  trustProxy: bool(env.TRUST_PROXY, false),
  dataDir,
  dbPath: path.join(dataDir, 'fleetstudio.sqlite'),
  logFormat: (env.LOG_FORMAT || 'pretty').toLowerCase() === 'json' ? 'json' : 'pretty',
  dirs: {
    templates: path.join(dataDir, 'templates'),
    uploads: path.join(dataDir, 'uploads'),
    fonts: path.join(dataDir, 'fonts'),
    models: path.join(dataDir, 'models'),
    thumbs: path.join(dataDir, 'thumbs'),
    inbox: path.join(dataDir, 'import-inbox'),
    logs: path.join(dataDir, 'logs'),
  },
  session: {
    userDays: 14,
    guestDays: 30,
    idleDays: 7,
    cookie: 'fs_sid',
  },
  oauth: {
    discord: {
      clientId: env.DISCORD_CLIENT_ID || '',
      clientSecret: env.DISCORD_CLIENT_SECRET || '',
      authorizeUrl: 'https://discord.com/oauth2/authorize',
      tokenUrl: 'https://discord.com/api/oauth2/token',
      userUrl: 'https://discord.com/api/users/@me',
      scope: 'identify',
      redirectUri: `${baseUrl}/auth/discord/callback`,
    },
    roblox: {
      clientId: env.ROBLOX_CLIENT_ID || '',
      clientSecret: env.ROBLOX_CLIENT_SECRET || '',
      authorizeUrl: 'https://apis.roblox.com/oauth/v1/authorize',
      tokenUrl: 'https://apis.roblox.com/oauth/v1/token',
      userUrl: 'https://apis.roblox.com/oauth/v1/userinfo',
      scope: 'openid profile',
      redirectUri: `${baseUrl}/auth/roblox/callback`,
    },
  },
  adminBootstrap: {
    discord: list(env.ADMIN_DISCORD_IDS),
    roblox: list(env.ADMIN_ROBLOX_IDS),
  },
  sync: {
    intervalMs: Math.max(0.01, Number(env.SYNC_INTERVAL_HOURS) || 6) * 3600 * 1000,
    runOnStart: bool(env.SYNC_ON_START, true),
    source: (env.TEMPLATE_SOURCE || 'auto').toLowerCase(),
    driveFolderId: env.TEMPLATE_DRIVE_FOLDER_ID || '189nYv-AOsjcROfpRF_Chx9ls0_-LsRG5', // ER:LC "Custom Liveries" library (override in .env)
    googleApiKey: env.GOOGLE_API_KEY || '',
    driveApiBase: env.DRIVE_API_BASE || 'https://www.googleapis.com/drive/v3',
    maxFileBytes: (Number(env.SYNC_MAX_FILE_MB) || 50) * 1024 * 1024,
    maxModelBytes: (Number(env.SYNC_MAX_MODEL_MB) || 80) * 1024 * 1024,
  },
  limits: {
    uploadBytes: 10 * 1024 * 1024,
    fontBytes: 3 * 1024 * 1024,
    jsonBytes: 2 * 1024 * 1024,
    projectBytes: 12 * 1024 * 1024,
    exportBytes: 160 * 1024 * 1024,
    maxPixels: 64 * 1000 * 1000,
  },
};

for (const d of Object.values(config.dirs)) fs.mkdirSync(d, { recursive: true });

module.exports = config;
