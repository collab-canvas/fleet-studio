'use strict';
/**
 * Human-readable logs.
 *   console:  19:44:40  INFO   Sync #3 finished: success
 *   file:     data/logs/server.log, same lines with the full date
 * LOG_FORMAT=json switches both to one JSON object per line (for log shippers). NO_COLOR=1 disables colours.
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');

const file = path.join(config.dirs.logs, 'server.log');
let dbRef = null;
function attachDb(d) { dbRef = d; }

const LABEL = { info: 'INFO ', warn: 'WARN ', error: 'ERROR' };
const COLOR = { info: '\x1b[36m', warn: '\x1b[33m', error: '\x1b[31m' };
const useColor = !!process.stdout.isTTY && !process.env.NO_COLOR;
const pad = (n) => String(n).padStart(2, '0');
function stamp(d, withDate) {
  const t = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return withDate ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${t}` : t;
}
function extras(x) {
  if (!x) return '';
  const parts = [];
  for (const [k, v] of Object.entries(x)) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${k}=${typeof v === 'object' ? JSON.stringify(v).slice(0, 200) : String(v).slice(0, 200)}`);
  }
  return parts.length ? '  ' + parts.join(' ') : '';
}

function write(level, message, extra) {
  const d = new Date();
  if (config.logFormat === 'json') {
    const line = JSON.stringify({ t: d.toISOString(), level, message, ...extra });
    if (level === 'error' || config.env !== 'test') console[level === 'error' ? 'error' : 'log'](line);
    try { fs.appendFileSync(file, line + '\n'); } catch { /* disk issues must not crash the app */ }
    return;
  }
  const body = `${LABEL[level]}  ${message}${extras(extra)}`;
  if (level === 'error' || config.env !== 'test') {
    const shown = useColor ? `\x1b[2m${stamp(d)}\x1b[0m  ${COLOR[level]}${LABEL[level]}\x1b[0m  ${message}${extras(extra)}` : `${stamp(d)}  ${body}`;
    console[level === 'error' ? 'error' : 'log'](shown);
  }
  try { fs.appendFileSync(file, `${stamp(d, true)}  ${body}\n`); } catch { /* ignore */ }
}

const logger = {
  attachDb,
  info: (m, x) => write('info', m, x),
  warn: (m, x) => write('warn', m, x),
  error(m, err, reqPath) {
    const stack = err && err.stack ? String(err.stack).slice(0, 4000) : undefined;
    write('error', `${m}${err && err.message ? ': ' + err.message : ''}`, { path: reqPath });
    try {
      if (dbRef) dbRef.run('INSERT INTO error_log(level, message, stack, path) VALUES (?,?,?,?)', 'error', String(m + (err && err.message ? ': ' + err.message : '')).slice(0, 500), stack || null, reqPath || null);
    } catch { /* ignore */ }
  },
};
module.exports = logger;
