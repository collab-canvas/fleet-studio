(async function () {
  const esc = FS.esc; await FS.boot('admin'); const app = document.getElementById('app');
  if (!FS.state.me.user || FS.state.me.user.isGuest || !FS.state.me.permissions.length) { app.innerHTML = '<div class="wrap page"><div class="empty">You do not have access to the admin area.<br><span class="small">(Permissions are enforced by the server, not by this page.)</span></div></div>'; return; }
  const can = FS.perm;
  const TABS = [['overview', 'Overview', 'admin.overview'], ['sync', 'Template sync', 'templates.manage'], ['vehicles', 'Vehicles & templates', 'templates.manage'], ['reports', 'Reports', 'community.moderate'], ['content', 'Designs & presets', 'community.moderate'], ['users', 'Users', 'users.manage'], ['system', 'System', 'system.view']].filter((t) => can(t[2]));
  let tab = location.hash.slice(1) || TABS[0][0]; let poll = null;
  app.innerHTML = `<div class="wrap page"><div class="page-head"><h1>Administration</h1></div><div class="tabs" id="tabs">${TABS.map(([k, l]) => `<button data-t="${k}">${l}</button>`).join('')}</div><div id="body"></div></div>`;
  const body = document.getElementById('body');
  const show = (t) => { tab = t; location.hash = t; clearInterval(poll); document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.t === t)); (V[t] || V.overview)(); };
  document.getElementById('tabs').onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) show(b.dataset.t); };
  const stat = (n, l) => `<div class="card"><div style="font:700 2rem var(--display)">${n}</div><div class="muted small">${l}</div></div>`;
  const err = (e) => FS.toast(e.message, 'err');
  const bs = (s) => `<span class="badge ${{ success: 'ok', partial: 'warn', failed: 'red', running: 'teal' }[s] || ''}">${s}</span>`;

  const V = {
    async overview() { try { const o = await FS.api('/api/admin/overview'); body.innerHTML = `<div class="grid sm">${stat(o.users, 'Registered users')}${stat(o.activeUsers7d, 'Active (7 days)')}${stat(o.guests, 'Guest sessions')}${stat(o.projects, 'Projects')}${stat(o.published, 'Published liveries')}${stat(o.vehicles, 'Vehicles')}${stat(o.templates, 'Templates')}${stat(o.presets, 'Presets')}${stat(o.openReports, 'Open reports')}</div>`; } catch (e) { err(e); } },

    async sync() {
      const draw = async () => {
        let d; try { d = await FS.api('/api/admin/sync'); } catch (e) { return err(e); }
        const s = d.status; const lr = s.lastRun; const sum = lr && lr.summary;
        body.innerHTML = `<div class="grid sm">${stat(s.running ? 'Running…' : lr ? lr.status : 'Never run', 'Current / last status')}${stat(s.lastSuccessfulRun ? FS.fmtTime(s.lastSuccessfulRun.finishedAt) : '—', 'Last successful sync')}${stat(s.nextRunAt ? FS.fmtTime(s.nextRunAt) : '—', `Next scheduled (every ${s.intervalHours}h)`)}${stat(s.totals.vehicles, 'Supported vehicles')}${stat(s.totals.templates, 'Active templates')}${stat(s.totals.versions, 'Stored template versions')}${stat(sum ? sum.newVehicles.length : 0, 'New vehicles (last run)')}${stat(sum ? sum.updatedTemplates : 0, 'Updated templates (last run)')}${stat(sum ? sum.failedDownloads : 0, 'Failed downloads (last run)')}</div>
        <div class="card" style="margin:20px 0"><div class="row between wrap-r"><div><b>Source: ${esc(s.source === 'drive' ? 'Google Drive (API)' : 'Local import inbox')}</b><div class="small muted">${s.sourceConfigured ? 'Configured.' : 'Not configured.'} ${s.source === 'local' ? 'Set GOOGLE_API_KEY and TEMPLATE_DRIVE_FOLDER_ID to sync from a shared Google Drive folder, or drop PNGs into data/import-inbox/&lt;Category&gt;/&lt;Vehicle&gt;/.' : ''}</div></div><div class="row"><button class="btn" id="probe">Check source access</button>${can('sync.run') ? `<button class="btn primary" id="runsync" ${s.running ? 'disabled' : ''}>Sync now</button>` : ''}</div></div><div id="probe-out" class="small" style="margin-top:10px"></div>${lr && lr.error ? `<div class="alert err small" style="margin-top:10px"><b>Last run failed:</b> ${esc(lr.error)}</div>` : ''}${sum && sum.note ? `<div class="alert warn small" style="margin-top:10px">${esc(sum.note)}</div>` : ''}</div>
        ${d.failed.length ? `<h3>Failed downloads &amp; errors</h3><table><tr><th>When</th><th>Vehicle</th><th>Message</th></tr>${d.failed.map((e) => `<tr><td>${FS.fmtTime(e.created_at)}</td><td>${esc(e.vehicle || '')}</td><td>${esc(e.message)}</td></tr>`).join('')}</table>` : ''}
        <h3 style="margin-top:24px">Updated templates (new versions)</h3>${d.updatedTemplates.length ? `<table><tr><th>Vehicle</th><th>File</th><th>Version</th><th>When</th></tr>${d.updatedTemplates.map((u) => `<tr><td>${esc(u.vehicle)}</td><td>${esc(u.original_filename)}</td><td>v${u.version}</td><td>${FS.fmtTime(u.created_at)}</td></tr>`).join('')}</table>` : '<div class="small muted">None yet.</div>'}
        <h3 style="margin-top:24px">Synchronisation log</h3><table><tr><th>#</th><th>Started</th><th>Trigger</th><th>Source</th><th>Status</th><th>New veh.</th><th>New tpl</th><th>Updated</th><th>Removed</th><th>Failed</th></tr>${d.runs.map((r) => `<tr><td>${r.id}</td><td>${FS.fmtTime(r.startedAt)}</td><td>${esc(r.trigger)}</td><td>${esc(r.sourceType || '')}</td><td>${bs(r.status)}</td><td>${r.summary ? r.summary.newVehicles.length : ''}</td><td>${r.summary ? r.summary.newTemplates : ''}</td><td>${r.summary ? r.summary.updatedTemplates : ''}</td><td>${r.summary ? r.summary.removedTemplates : ''}</td><td>${r.summary ? r.summary.failedDownloads : ''}</td></tr>`).join('') || '<tr><td colspan="10" class="muted">No sync has run yet.</td></tr>'}</table>
        <h3 style="margin-top:24px">Recent events</h3><table>${d.events.slice(0, 40).map((e) => `<tr><td style="white-space:nowrap">${FS.fmtTime(e.created_at)}</td><td><span class="badge ${e.level === 'error' ? 'red' : e.level === 'warn' ? 'warn' : ''}">${esc(e.kind)}</span></td><td>${esc(e.message)}</td></tr>`).join('') || '<tr><td class="muted">No events.</td></tr>'}</table>`;
        document.getElementById('probe').onclick = async () => { const o = document.getElementById('probe-out'); o.textContent = 'Checking…'; try { const r = await FS.api('/api/admin/sync/probe'); o.innerHTML = `<div class="alert ${r.ok ? 'info' : 'err'}">${esc(r.detail)}</div>`; } catch (e) { o.textContent = e.message; } };
        const rs = document.getElementById('runsync'); if (rs) rs.onclick = async () => { try { await FS.api('/api/admin/sync/run', { method: 'POST' }); FS.toast('Sync started', 'ok'); setTimeout(draw, 1500); } catch (e) { err(e); } };
        if (s.running) setTimeout(() => tab === 'sync' && draw(), 3000);
      };
      await draw();
    },

    async vehicles() {
      const draw = async () => {
        let d; try { d = await FS.api('/api/admin/vehicles'); } catch (e) { return err(e); }
        body.innerHTML = `<div class="card" style="margin-bottom:20px"><h3>Manual template import (fallback)</h3><p class="small muted">Use when automatic discovery isn't possible. Upload one or more template PNGs for a vehicle. Filenames become the section names and the export filenames, so keep the official names. New vehicles start as <i>pending</i> until you approve them below.</p><div class="row wrap-r"><input type="text" id="mv" placeholder="Vehicle name" style="max-width:240px"><input type="text" id="mc" placeholder="Category (e.g. Police)" style="max-width:200px"><input type="file" id="mf" accept="image/png" multiple style="max-width:260px"><button class="btn primary" id="mgo">Import</button></div></div>
        <table><tr><th>Vehicle</th><th>Category</th><th>Status</th><th>Sections</th><th>3D model key</th><th></th></tr>${d.vehicles.map((v) => `<tr><td><b>${esc(v.name)}</b><div class="small dim">${esc(v.slug)} · ${esc(v.sourceType)}</div></td><td>${esc(v.category)}</td><td><span class="badge ${v.status === 'active' ? 'ok' : v.status === 'pending' ? 'warn' : 'red'}">${v.status}</span></td><td class="small">${v.sections.map((s) => `${esc(s.label)} <span class="dim">(${s.width}×${s.height} v${s.version}${s.status !== 'active' ? ', ' + s.status : ''})</span>`).join('<br>')}</td><td><input type="text" data-mk="${v.id}" value="${esc(v.modelKey || '')}" placeholder="none" style="width:130px"><div class="row gap-s" style="margin-top:6px"><label class="btn sm" style="cursor:pointer">Upload .glb<input type="file" accept=".glb" hidden data-md="${v.id}"></label>${v.modelKey ? `<button class="btn sm danger" data-mdel="${v.id}">Remove</button>` : ''}</div></td><td><div class="row wrap-r gap-s">${v.status !== 'active' ? `<button class="btn sm primary" data-st="${v.id}:active">Approve</button>` : `<button class="btn sm" data-st="${v.id}:disabled">Disable</button>`}<button class="btn sm" data-rn="${v.id}" data-n="${esc(v.name)}">Rename</button></div></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No vehicles.</td></tr>'}</table>`;
        document.getElementById('mgo').onclick = async () => {
          const name = document.getElementById('mv').value.trim(); const cat = document.getElementById('mc').value.trim() || 'Uncategorised'; const files = [...document.getElementById('mf').files];
          if (!name || !files.length) return FS.toast('Enter a vehicle name and choose PNG files', 'err');
          let ok = 0; for (const f of files) { try { await FS.api(`/api/admin/templates/upload?vehicle=${encodeURIComponent(name)}&category=${encodeURIComponent(cat)}&filename=${encodeURIComponent(f.name)}`, { method: 'POST', body: await f.arrayBuffer(), headers: { 'Content-Type': 'application/octet-stream' } }); ok++; } catch (e) { FS.toast(`${f.name}: ${e.message}`, 'err'); } }
          FS.toast(`Imported ${ok} of ${files.length}`, ok ? 'ok' : 'err'); draw();
        };
        body.querySelectorAll('[data-st]').forEach((b) => b.onclick = async () => { const [id, st] = b.dataset.st.split(':'); try { await FS.api(`/api/admin/vehicles/${id}`, { method: 'PATCH', json: { status: st } }); draw(); } catch (e) { err(e); } });
        body.querySelectorAll('[data-rn]').forEach((b) => b.onclick = async () => { const n = await FS.prompt('Vehicle name', b.dataset.n); if (n) { try { await FS.api(`/api/admin/vehicles/${b.dataset.rn}`, { method: 'PATCH', json: { name: n } }); draw(); } catch (e) { err(e); } } });
        body.querySelectorAll('[data-md]').forEach((i) => i.onchange = async () => { const f = i.files[0]; if (!f) return; try { FS.toast('Uploading model…'); await FS.api(`/api/admin/vehicles/${i.dataset.md}/model?filename=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f }); FS.toast('3D model saved', 'ok'); draw(); } catch (e) { err(e); } });
        body.querySelectorAll('[data-mdel]').forEach((b) => b.onclick = async () => { if (!(await FS.confirm("Remove this vehicle's 3D model?", 'Remove', true))) return; try { await FS.api(`/api/admin/vehicles/${b.dataset.mdel}/model`, { method: 'DELETE' }); FS.toast('Removed', 'ok'); draw(); } catch (e) { err(e); } });
        body.querySelectorAll('[data-mk]').forEach((i) => i.onchange = async () => { try { await FS.api(`/api/admin/vehicles/${i.dataset.mk}`, { method: 'PATCH', json: { modelKey: i.value.trim() } }); FS.toast('Saved', 'ok'); } catch (e) { err(e); } });
      };
      await draw();
    },

    async reports() {
      const draw = async () => {
        let d; try { d = await FS.api('/api/admin/reports?status=open'); } catch (e) { return err(e); }
        body.innerHTML = d.reports.length ? `<table><tr><th>When</th><th>Type</th><th>Target</th><th>Reason</th><th>Reporter</th><th></th></tr>${d.reports.map((r) => `<tr><td>${FS.fmtTime(r.createdAt)}</td><td>${r.targetType}</td><td>${r.target ? `${r.targetType === 'design' ? `<a href="/design/${esc(r.target.id)}" target="_blank">${esc(r.target.title)}</a>` : esc(r.target.title)} <span class="badge">${esc(r.target.status)}</span>` : '<span class="dim">gone</span>'}</td><td>${esc(r.reason)}<div class="small dim">${esc(r.details)}</div></td><td>${esc(r.reporter)}</td><td><div class="row wrap-r gap-s"><button class="btn sm" data-rs="${r.id}:hide">Hide</button><button class="btn sm danger" data-rs="${r.id}:remove">Remove</button><button class="btn sm ghost" data-rs="${r.id}:dismiss">Dismiss</button></div></td></tr>`).join('')}</table>` : '<div class="empty">No open reports.</div>';
        body.querySelectorAll('[data-rs]').forEach((b) => b.onclick = async () => { const [id, action] = b.dataset.rs.split(':'); try { await FS.api(`/api/admin/reports/${id}/resolve`, { method: 'POST', json: { action } }); draw(); } catch (e) { err(e); } });
      }; await draw();
    },

    async content() {
      const draw = async () => {
        let ds; let ps; try { [ds, ps] = await Promise.all([FS.api('/api/admin/designs'), FS.api('/api/admin/presets')]); } catch (e) { return err(e); }
        body.innerHTML = `<h3>Published designs</h3><table><tr><th>Title</th><th>Author</th><th>Status</th><th>Likes</th><th></th></tr>${ds.designs.map((d) => `<tr><td><a href="/design/${esc(d.id)}" target="_blank">${esc(d.title)}</a></td><td>${esc(d.author)}</td><td><span class="badge ${d.status === 'published' ? 'ok' : 'red'}">${d.status}</span>${d.featured ? ' <span class="badge warn">featured</span>' : ''}</td><td>${d.likes}</td><td><div class="row wrap-r gap-s"><button class="btn sm" data-f="${d.id}:${d.featured ? 0 : 1}">${d.featured ? 'Unfeature' : 'Feature'}</button><button class="btn sm" data-ds="${d.id}:${d.status === 'published' ? 'hidden' : 'published'}">${d.status === 'published' ? 'Hide' : 'Restore'}</button><button class="btn sm danger" data-ds="${d.id}:removed">Remove</button></div></td></tr>`).join('') || '<tr><td colspan="5" class="muted">None.</td></tr>'}</table>
        <h3 style="margin-top:28px">Community presets</h3><table><tr><th>Name</th><th>Category</th><th>Author</th><th>Status</th><th></th></tr>${ps.presets.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.category)}</td><td>${esc(p.author || '')}</td><td><span class="badge">${p.status}</span></td><td><div class="row gap-s"><button class="btn sm" data-ps="${p.id}:${p.status === 'published' ? 'hidden' : 'published'}">${p.status === 'published' ? 'Hide' : 'Restore'}</button><button class="btn sm danger" data-ps="${p.id}:removed">Remove</button></div></td></tr>`).join('') || '<tr><td colspan="5" class="muted">None.</td></tr>'}</table>`;
        const act = (sel, fn) => body.querySelectorAll(sel).forEach((b) => b.onclick = async () => { try { await fn(...b.dataset[Object.keys(b.dataset)[0]].split(':')); draw(); } catch (e) { err(e); } });
        act('[data-f]', (id, v) => FS.api(`/api/admin/designs/${id}`, { method: 'PATCH', json: { featured: v === '1' } }));
        act('[data-ds]', (id, s) => FS.api(`/api/admin/designs/${id}`, { method: 'PATCH', json: { status: s } }));
        act('[data-ps]', (id, s) => FS.api(`/api/admin/presets/${id}`, { method: 'PATCH', json: { status: s } }));
      }; await draw();
    },

    async users() {
      let q = ''; const draw = async () => {
        let d; try { d = await FS.api('/api/admin/users?q=' + encodeURIComponent(q)); } catch (e) { return err(e); }
        body.innerHTML = `<input type="search" id="uq" placeholder="Search users" value="${esc(q)}" style="max-width:320px;margin-bottom:14px"><table><tr><th>User</th><th>Providers</th><th>Role</th><th>Joined</th><th>Last seen</th><th></th></tr>${d.users.map((u) => `<tr><td><a href="/u/${esc(u.username)}" target="_blank">${esc(u.username)}</a>${u.banned ? ' <span class="badge red">suspended</span>' : ''}</td><td>${u.providers.join(', ')}</td><td><select data-role="${u.id}" ${FS.state.me.user.role !== 'admin' ? 'disabled' : ''} style="width:auto">${['user', 'moderator', 'admin'].map((r) => `<option ${u.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></td><td>${FS.fmtDate(u.createdAt)}</td><td>${FS.fmtDate(u.lastSeenAt)}</td><td><button class="btn sm ${u.banned ? '' : 'danger'}" data-ban="${u.id}:${u.banned ? 0 : 1}">${u.banned ? 'Restore' : 'Suspend'}</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No users.</td></tr>'}</table>`;
        const inp = document.getElementById('uq'); inp.oninput = () => { clearTimeout(inp._t); inp._t = setTimeout(() => { q = inp.value; draw().then(() => { const n = document.getElementById('uq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 300); };
        body.querySelectorAll('[data-role]').forEach((s) => s.onchange = async () => { try { await FS.api(`/api/admin/users/${s.dataset.role}`, { method: 'PATCH', json: { role: s.value } }); FS.toast('Role updated', 'ok'); } catch (e) { err(e); draw(); } });
        body.querySelectorAll('[data-ban]').forEach((b) => b.onclick = async () => { const [id, v] = b.dataset.ban.split(':'); let reason = ''; if (v === '1') { reason = await FS.prompt('Reason for suspension (shown to admins)'); if (reason === null) return; } try { await FS.api(`/api/admin/users/${id}`, { method: 'PATCH', json: { banned: v === '1', reason } }); draw(); } catch (e) { err(e); } });
      }; await draw();
    },

    async system() {
      const draw = async () => {
        let s; let er; try { [s, er] = await Promise.all([FS.api('/api/admin/system'), FS.api('/api/admin/errors')]); } catch (e) { return err(e); }
        const st = s.storage; const total = st.templatesBytes + st.uploadsBytes + st.thumbsBytes + st.logsBytes + s.database.sizeBytes;
        body.innerHTML = `<div class="grid sm">${stat(s.database.ok ? 'Healthy' : 'Problem', `Database (${s.database.ms}ms, ${FS.fmtBytes(s.database.sizeBytes)})`)}${stat(Math.floor(s.uptimeSeconds / 3600) + 'h ' + Math.floor(s.uptimeSeconds % 3600 / 60) + 'm', 'Uptime')}${stat(s.memoryMb + ' MB', 'Memory (RSS)')}${stat(s.errors24h, 'Server errors (24h)')}${stat(FS.fmtBytes(total), 'Storage used')}${stat(s.node, 'Node.js')}</div>
        <h3 style="margin-top:24px">API health</h3><table><tr><td>Database integrity</td><td>${s.database.integrity || ''} (${s.database.migrations} migrations applied, journal ${s.database.journal})</td></tr><tr><td>Discord OAuth</td><td>${s.oauth.discordConfigured ? '<span class="badge ok">configured</span>' : '<span class="badge warn">not configured</span>'}</td></tr><tr><td>Roblox OAuth</td><td>${s.oauth.robloxConfigured ? '<span class="badge ok">configured</span>' : '<span class="badge warn">not configured</span>'}</td></tr><tr><td>Template source</td><td>${esc(s.sync.source)} ${s.sync.configured ? '<span class="badge ok">configured</span>' : '<span class="badge warn">not configured</span>'}</td></tr></table>
        <h3 style="margin-top:24px">Storage</h3><table>${[['Templates', st.templatesBytes], ['Uploads', st.uploadsBytes], ['Thumbnails', st.thumbsBytes], ['Logs', st.logsBytes], ['Database', s.database.sizeBytes]].map(([n, b]) => `<tr><td>${n}</td><td>${FS.fmtBytes(b)}</td></tr>`).join('')}</table>
        <h3 style="margin-top:24px">Recent server errors</h3>${er.errors.length ? `<table>${er.errors.map((e) => `<tr><td style="white-space:nowrap">${FS.fmtTime(e.created_at)}</td><td>${esc(e.message)}<div class="small dim">${esc(e.path || '')}</div></td></tr>`).join('')}</table>` : '<div class="small muted">No errors logged.</div>'}`;
      }; await draw();
    },
  };
  show(TABS.find((t) => t[0] === tab) ? tab : TABS[0][0]);
})();
