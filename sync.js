'use strict';
/**
 * FleetStudio Template Sync Engine.
 * - runs every SYNC_INTERVAL_HOURS (default 6) and on demand from the admin dashboard
 * - compares the source listing with the database using file ids, modified time, size and content hashes
 * - only downloads new or changed files; preserves every previous version; never deletes (marks removed)
 * - logs every attempt in sync_runs / sync_events and reports failures honestly
 */
const { get, all, run, insert, now } = require('./db');
const config = require('./config');
const logger = require('./logger');
const store = require('./store');
const { pickSource, SourceError } = require('./sources');
const models = require('./models');

class SyncEngine {
  constructor(sourceFactory = pickSource) {
    this.sourceFactory = sourceFactory;
    this.running = false;
    this.timer = null;
    this.nextRunAt = null;
  }

  status() {
    const last = get('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1');
    const lastOk = get("SELECT * FROM sync_runs WHERE status IN ('success','partial') ORDER BY id DESC LIMIT 1");
    const src = this.sourceFactory();
    return {
      running: this.running, source: src.type, sourceConfigured: src.configured,
      intervalHours: config.sync.intervalMs / 3600000,
      nextRunAt: this.nextRunAt ? new Date(this.nextRunAt).toISOString() : null,
      lastRun: last ? this.serializeRun(last) : null,
      lastSuccessfulRun: lastOk ? this.serializeRun(lastOk) : null,
      totals: {
        vehicles: get("SELECT COUNT(*) c FROM vehicles WHERE status = 'active'").c,
        templates: get("SELECT COUNT(*) c FROM vehicle_templates WHERE status = 'active'").c,
        versions: get('SELECT COUNT(*) c FROM template_versions').c,
        removedTemplates: get("SELECT COUNT(*) c FROM vehicle_templates WHERE status = 'removed'").c,
      },
    };
  }

  serializeRun(r) {
    let summary = null; try { summary = r.summary_json ? JSON.parse(r.summary_json) : null; } catch { /* ignore */ }
    return { id: r.id, startedAt: r.started_at, finishedAt: r.finished_at, trigger: r.trigger, sourceType: r.source_type, status: r.status, summary, error: r.error };
  }

  event(runId, level, kind, message, extra = {}) {
    insert('INSERT INTO sync_events(run_id, level, kind, message, vehicle_id, template_id) VALUES (?,?,?,?,?,?)', runId, level, kind, String(message).slice(0, 1000), extra.vehicleId || null, extra.templateId || null);
  }

  async run({ trigger = 'schedule' } = {}) {
    if (this.running) return { skipped: true, reason: 'A sync is already running' };
    this.running = true;
    const source = this.sourceFactory();
    const runId = insert('INSERT INTO sync_runs(trigger, source_type, status) VALUES (?,?,?)', trigger, source.type, 'running');
    const summary = { modelsPulled: 0, vehiclesSeen: 0, newVehicles: [], newTemplates: 0, updatedTemplates: 0, removedTemplates: 0, removedVehicles: [], unchanged: 0, failedDownloads: 0, note: null };
    try {
      if (!source.configured) throw new SourceError('No template source is configured.', { code: 'not_configured' });
      const listing = await source.listVehicles();
      summary.vehiclesSeen = listing.vehicles.length;

      if (!listing.vehicles.length) {
        summary.note = source.type === 'local'
          ? 'Local import inbox is empty - nothing to sync. Configure Google Drive or place files in the inbox.'
          : 'The source listing contained no vehicle folders with PNG files. No changes were made (and nothing was marked removed).';
        this.event(runId, 'warn', 'empty_listing', summary.note);
        return this.finish(runId, 'success', summary);
      }

      const touchedVehicles = new Set();
      for (const sv of listing.vehicles) {
        const { vehicle, created } = store.upsertVehicle({ sourceKey: sv.sourceKey, sourceType: source.type, name: sv.name, category: sv.category });
        if (created) { summary.newVehicles.push(vehicle.name); this.event(runId, 'info', 'new_vehicle', `New vehicle discovered: ${vehicle.name} (${vehicle.category})`, { vehicleId: vehicle.id }); }
        const seenFileIds = new Set();
        for (const f of sv.files) {
          seenFileIds.add(f.id);
          const existing = get('SELECT t.*, tv.source_md5, tv.source_modified, tv.size_bytes FROM vehicle_templates t LEFT JOIN template_versions tv ON tv.id = t.current_version_id WHERE t.vehicle_id = ? AND t.source_file_id = ?', vehicle.id, f.id);
          if (existing && existing.status !== 'removed' && existing.current_version_id) {
            const sameHash = f.md5 && existing.source_md5 && f.md5 === existing.source_md5;
            const sameMeta = !f.md5 && f.modifiedTime && existing.source_modified === f.modifiedTime && (f.size == null || f.size === existing.size_bytes);
            if (sameHash || sameMeta) { summary.unchanged++; continue; }   // do not re-download unchanged files
          }
          try {
            const buf = await source.download(f);
            const r = await store.upsertTemplateFile({ vehicleId: vehicle.id, sourceFileId: f.id, filename: f.name, buffer: buf, sourceModified: f.modifiedTime, sourceMd5: f.md5 });
            touchedVehicles.add(vehicle.id);
            if (r.action === 'created') { summary.newTemplates++; this.event(runId, 'info', 'new_template', `New template: ${vehicle.name} / ${f.name}`, { vehicleId: vehicle.id, templateId: r.templateId }); }
            else if (r.action === 'updated') { summary.updatedTemplates++; this.event(runId, 'info', 'updated_template', `Template changed (new version stored, previous kept): ${vehicle.name} / ${f.name}`, { vehicleId: vehicle.id, templateId: r.templateId }); }
            else summary.unchanged++;
          } catch (e) {
            summary.failedDownloads++;
            this.event(runId, 'error', 'download_failed', `${vehicle.name} / ${f.name}: ${e.message}`, { vehicleId: vehicle.id, templateId: existing && existing.id });
          }
        }
        // removed/inaccessible templates for this vehicle: mark, never delete
        if (listing.complete) {
          for (const t of all("SELECT * FROM vehicle_templates WHERE vehicle_id = ? AND status = 'active'", vehicle.id)) {
            if (!seenFileIds.has(t.source_file_id) && !String(t.source_file_id).startsWith('manual:')) {
              store.markTemplateRemoved(t.id); summary.removedTemplates++;
              this.event(runId, 'warn', 'removed_template', `Template no longer available at source (kept for existing projects): ${vehicle.name} / ${t.original_filename}`, { vehicleId: vehicle.id, templateId: t.id });
            }
          }
        }
        await store.finalizeVehicle(vehicle.id);

        // 3D model: a .glb sitting in the vehicle's folder is pulled once and re-pulled only when it changes
        const glb = (sv.models || [])[0];
        if (glb) {
          try {
            const have = models.meta(vehicle.slug);
            const same = models.has(vehicle.slug) && have.sourceId === glb.id && ((glb.md5 && have.md5 === glb.md5) || (!glb.md5 && have.modified === glb.modifiedTime));
            if (!same) {
              const buf = await source.download(glb);
              models.save(vehicle.slug, buf, { source: source.type, sourceId: glb.id, md5: glb.md5 || null, modified: glb.modifiedTime || null, filename: glb.name });
              summary.modelsPulled++; this.event(runId, 'info', 'model_pulled', `3D model pulled: ${vehicle.name} (${glb.name})`, { vehicleId: vehicle.id });
            }
            run('UPDATE vehicles SET model_key = ? WHERE id = ? AND (model_key IS NULL OR model_key = ?)', vehicle.slug, vehicle.id, vehicle.slug);
          } catch (e) { this.event(runId, 'error', 'model_failed', `${vehicle.name} / ${glb.name}: ${e.message}`, { vehicleId: vehicle.id }); }
        }
      }

      // vehicles that disappeared from a complete listing
      const known = get("SELECT COUNT(*) c FROM vehicles WHERE source_type = ? AND source_key IS NOT NULL AND status = 'active'", source.type).c;
      // Safety: if this listing is far smaller than what we already have, Drive most likely returned a partial answer
      // (rate limit, permission hiccup). Never hide vehicles because of that - keep everything and say so.
      const suspicious = known >= 4 && listing.vehicles.length < known * 0.5;
      if (suspicious) { summary.note = `Listing returned ${listing.vehicles.length} vehicles but ${known} are known: treated as a partial answer, nothing was removed.`; this.event(runId, 'warn', 'partial_listing', summary.note); }
      if (listing.complete && !suspicious) {
        const seenKeys = new Set(listing.vehicles.map((v) => v.sourceKey));
        for (const v of all("SELECT * FROM vehicles WHERE source_type = ? AND source_key IS NOT NULL AND status IN ('active','pending')", source.type)) {
          if (!seenKeys.has(v.source_key)) {
            run("UPDATE vehicles SET status = 'removed', last_updated_at = ? WHERE id = ?", now(), v.id);
            run("UPDATE vehicle_templates SET status = 'removed' WHERE vehicle_id = ? AND status = 'active'", v.id);
            summary.removedVehicles.push(v.name);
            this.event(runId, 'warn', 'removed_vehicle', `Vehicle no longer at source (kept for existing projects): ${v.name}`, { vehicleId: v.id });
          }
        }
      }
      return this.finish(runId, summary.failedDownloads ? 'partial' : 'success', summary);
    } catch (e) {
      const msg = e instanceof SourceError ? e.message : `Unexpected sync failure: ${e.message}`;
      if (!(e instanceof SourceError)) logger.error('sync failed', e);
      this.event(runId, 'error', 'sync_failed', msg);
      return this.finish(runId, 'failed', summary, msg);
    } finally {
      this.running = false;
    }
  }

  finish(runId, status, summary, error = null) {
    run('UPDATE sync_runs SET finished_at = ?, status = ?, summary_json = ?, error = ? WHERE id = ?', now(), status, JSON.stringify(summary), error, runId);
    const s = summary; const bits = [`${s.vehiclesSeen} vehicles`, `${s.newTemplates} new templates`, `${s.updatedTemplates} updated`, `${s.unchanged} unchanged`, `${s.removedTemplates} removed`, `${s.failedDownloads} failed`, `${s.modelsPulled || 0} 3D models`];
    const msg = `Sync #${runId} ${status.toUpperCase()}: ${bits.join(' | ')}`;
    (status === 'failed' ? logger.warn : logger.info)(msg);
    if (s.newVehicles && s.newVehicles.length) logger.info(`  new vehicles: ${s.newVehicles.join(', ')}`);
    if (s.removedVehicles && s.removedVehicles.length) logger.warn(`  vehicles no longer at the source: ${s.removedVehicles.join(', ')}`);
    if (s.note) logger.info(`  note: ${s.note}`);
    if (error) logger.warn(`  reason: ${error}`);
    return { id: runId, status, summary, error };
  }

  start() {
    const tick = () => {
      this.nextRunAt = Date.now() + config.sync.intervalMs;
      this.run({ trigger: 'schedule' }).catch((e) => logger.error('scheduled sync crashed', e));
    };
    this.nextRunAt = Date.now() + config.sync.intervalMs;
    this.timer = setInterval(tick, config.sync.intervalMs);
    this.timer.unref();
    if (config.sync.runOnStart) setTimeout(() => { this.run({ trigger: 'startup' }).catch((e) => logger.error('startup sync crashed', e)); }, 3000).unref();
  }
  stop() { if (this.timer) clearInterval(this.timer); }
}

module.exports = { SyncEngine };
