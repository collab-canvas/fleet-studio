(async function () {
  const esc = FS.esc; await FS.boot('projects'); const app = document.getElementById('app'); const me = FS.state.me;
  if (!me.user) { app.innerHTML = `<div class="wrap page"><div class="empty">Continue as a guest or sign in to start projects.<br><br><a class="btn primary" href="/signin?next=/projects">Sign in or continue as guest</a></div></div>`; return; }
  const claim = new URLSearchParams(location.search).get('claimGuest') === '1';
  const load = async () => (await FS.api('/api/projects')).projects;
  const draw = async () => {
    let list = []; try { list = await load(); } catch (e) { FS.toast(e.message, 'err'); }
    app.innerHTML = `<div class="wrap page"><div class="page-head"><div><h1>My Projects</h1><p class="muted" style="margin:6px 0 0">${me.user.isGuest ? 'Guest projects are stored on this server for 30 days of inactivity. <a href="/signin">Sign in</a> to keep them permanently.' : 'Projects autosave while you design.'}</p></div><a class="btn primary" href="/vehicles">+ New project</a></div>
      <div id="claim"></div>${list.length ? `<div class="grid">${list.map((p) => `<div class="tile"><a class="thumb" href="/editor/${p.id}">${p.thumbnailUrl ? `<img loading="lazy" src="${p.thumbnailUrl}" alt="">` : '<span>No preview yet</span>'}</a><div class="meta"><a href="/editor/${p.id}"><b>${esc(p.name)}</b></a><div class="small muted">${esc(p.vehicle ? p.vehicle.name : 'Vehicle removed')} · ${p.sectionCount} sections</div><div class="row small dim" style="margin:6px 0">${FS.fmtDate(p.updatedAt)} <span class="badge ${p.visibility === 'public' ? 'teal' : ''}">${p.visibility}</span>${p.outdatedCount ? '<span class="badge warn">template update</span>' : ''}</div>
        <div class="row wrap-r gap-s"><button class="btn sm" data-a="rename" data-id="${p.id}" data-n="${esc(p.name)}">Rename</button><button class="btn sm" data-a="dup" data-id="${p.id}">Duplicate</button><button class="btn sm" data-a="vis" data-id="${p.id}" data-v="${p.visibility}">Visibility</button><button class="btn sm danger" data-a="del" data-id="${p.id}">Delete</button></div></div></div>`).join('')}</div>` : '<div class="empty">No projects yet.<br><br><a class="btn primary" href="/vehicles">Pick a vehicle and start designing</a></div>'}</div>`;
    if (claim && !me.user.isGuest && me.pendingGuestProjects) document.getElementById('claim').innerHTML = `<div class="alert info row between wrap-r" style="margin-bottom:18px"><span>You have ${me.pendingGuestProjects} project${me.pendingGuestProjects === 1 ? '' : 's'} from your guest session. Move ${me.pendingGuestProjects === 1 ? 'it' : 'them'} into your account?</span><button class="btn sm primary" id="claim-go">Move to my account</button></div>`;
    const cg = document.getElementById('claim-go'); if (cg) cg.onclick = async () => { const r = await FS.api('/api/auth/transfer-guest', { method: 'POST' }); FS.toast(`Moved ${r.moved} project(s)`, 'ok'); me.pendingGuestProjects = 0; draw(); };
  };
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return; const id = b.dataset.id;
    try {
      if (b.dataset.a === 'rename') { const n = await FS.prompt('Rename project', b.dataset.n); if (n) { await FS.api(`/api/projects/${id}`, { method: 'PUT', json: { name: n } }); draw(); } }
      else if (b.dataset.a === 'dup') { await FS.api(`/api/projects/${id}/duplicate`, { method: 'POST' }); FS.toast('Duplicated', 'ok'); draw(); }
      else if (b.dataset.a === 'del') { if (await FS.confirm('Delete this project permanently?', 'Delete', true)) { await FS.api(`/api/projects/${id}`, { method: 'DELETE' }); draw(); } }
      else if (b.dataset.a === 'vis') {
        const m = FS.modal(`<h2>Project visibility</h2><select id="vv"><option value="private">Private - only me</option><option value="unlisted">Unlisted - anyone with the link</option><option value="public">Public</option></select><p class="small dim" style="margin-top:8px">Link: ${location.origin}/editor/${id}</p><div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">Save</button></div>`);
        m.el.querySelector('#vv').value = b.dataset.v;
        m.el.addEventListener('click', async (ev) => { const x = ev.target.closest('[data-x]'); if (!x) return; const v = m.el.querySelector('#vv').value; m.close(); if (x.dataset.x === 'yes') { try { await FS.api(`/api/projects/${id}`, { method: 'PUT', json: { visibility: v } }); draw(); } catch (er) { FS.toast(er.message, 'err'); } } });
      }
    } catch (er) { FS.toast(er.message, 'err'); }
  });
  draw();
})();
