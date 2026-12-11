'use strict';
const fs = require('fs');
const path = require('path');
const { db } = require('./db');

function migrate(log = console.log) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((r) => r.name));
  const dir = __dirname; // flat layout: .sql migrations sit next to this file
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  let count = 0;
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)').run(f, new Date().toISOString());
      db.exec('COMMIT');
      log(`migration applied: ${f}`); count++;
    } catch (e) { db.exec('ROLLBACK'); throw new Error(`Migration ${f} failed: ${e.message}`); }
  }
  return count;
}

if (require.main === module) { migrate(); console.log('migrations up to date'); }
module.exports = { migrate };
