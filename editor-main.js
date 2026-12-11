/* Editor bootstrap */
(async function () {
  const esc = FS.esc; const $ = (s, r = document) => r.querySelector(s);
  const pid = (location.pathname.match(/^\/editor\/([^/]+)/) || [])[1];
  if (!pid) { location.replace('/vehicles'); return; }
  ED.pid = pid;

  try { await FS.ensureSession(); } catch (e) { document.body.innerHTML = '<p style="padding:40px">Could not reach the server.</p>'; return; }
  FS.wireThemeSwitch();
  let proj;
  try { proj = (await FS.api(`/api/projects/${pid}`)).project; } catch (e) {
    document.body.innerHTML = `<div class="wrap page center"><h1>Project not found</h1><p class="muted">${esc(e.message)}</p><a class="btn primary" href="/projects">My projects</a> <a class="btn" href="/vehicles">Start a new one</a></div>`; return;
  }
  ED.meta = proj; ED.data = proj.data; ED.rev = proj.rev; ED.readOnly = !proj.isOwner;
  document.title = `${proj.name} · FleetStudio`;
  $('#proj-name').value = proj.name;
  try { ED.vehicle = proj.vehicle ? (await FS.api(`/api/vehicles/${proj.vehicle.slug}`)).vehicle : null; } catch { ED.vehicle = proj.vehicle; }

  // crash-recovery: newer local backup of the same revision
  try {
    const raw = localStorage.getItem(`fs-backup-${pid}`);
    if (raw && !ED.readOnly) { const b = JSON.parse(raw); if (b.rev === proj.rev && b.t > Date.parse(proj.updatedAt) + 1000) { ED.data = b.data; ED.dirty = true; FS.toast('Recovered unsaved changes from your last session', 'ok'); } }
  } catch { /* ignore */ }

  ED.initCanvas(); await ED.loadCustomFonts();
  ED.setGuides(true);
  await ED.loadSection(ED.data.activeSection && ED.data.sections[ED.data.activeSection] ? ED.data.activeSection : ED.data.sectionOrder[0]);
  ED.renderRail(); ED.renderTabs(); ED.renderPanel(); ED.renderRight();
  $('#save-state').textContent = ED.readOnly ? 'View only' : (ED.dirty ? 'Unsaved changes…' : 'All changes saved');
  if (ED.dirty) ED.markDirty();

  // ---- banners
  const bar = $('#outdated-bar');
  const outdated = (proj.templateStatus || []).filter((s) => s.outdated);
  if (ED.readOnly) {
    bar.classList.remove('hidden'); bar.innerHTML = `You are viewing <b>${esc(proj.name)}</b>, someone else's project. <button class="btn sm primary" id="mk-copy">Make my own editable copy</button>`;
    $('#mk-copy').onclick = async () => { try { const d = await FS.api(`/api/projects/${pid}/duplicate`, { method: 'POST' }); location.href = `/editor/${d.project.id}`; } catch (e) { FS.toast(e.message, 'err'); } };
    $('#proj-name').disabled = true; $('#b-save').disabled = true;
  } else if (outdated.length) {
    bar.classList.remove('hidden');
    bar.innerHTML = `The official template for ${outdated.length} section${outdated.length === 1 ? '' : 's'} of this vehicle has been updated. Your artwork is untouched. <button class="btn sm" id="upd-tpl">Update templates (keeps a backup copy)</button>`;
    $('#upd-tpl').onclick = async () => {
      if (!(await FS.confirm('Update to the newest templates? A backup copy of this project is created first. Artwork is rescaled if the template size changed, so review the result.', 'Update'))) return;
      try { ED.storeActive(); await ED.save(); const r = await FS.api(`/api/projects/${pid}/update-templates`, { method: 'POST' }); FS.toast(`Updated ${r.updatedSections} section(s). Backup saved to My Projects.`, 'ok'); ED.dirty = false; location.reload(); } catch (e) { FS.toast(e.message, 'err'); }
    };
  }
  if (ED.vehicle && ED.vehicle.status !== 'active') { bar.classList.remove('hidden'); bar.textContent = `This vehicle is currently ${ED.vehicle.status} in the library. Your project still works with the template versions it was made with.`; }

  // ---- toolbar
  $('#proj-name').onchange = async (e) => { const n = e.target.value.trim(); if (!n) { e.target.value = ED.meta.name; return; } try { await FS.api(`/api/projects/${pid}`, { method: 'PUT', json: { name: n } }); ED.meta.name = n; document.title = `${n} · FleetStudio`; const cur = await FS.api(`/api/projects/${pid}`); ED.rev = cur.project.rev; } catch (er) { FS.toast(er.message, 'err'); } };
  $('#b-undo').onclick = () => ED.undo(); $('#b-redo').onclick = () => ED.redo();
  $('#z-in').onclick = () => ED.setZoom(ED.zoom * 1.2); $('#z-out').onclick = () => ED.setZoom(ED.zoom / 1.2); $('#z-fit').onclick = () => ED.zoomFit();
  $('#b-guides').onclick = () => ED.setGuides(!ED.guides);
  // Canvas backdrop: many official templates are white or light line art, which vanishes on a light grid.
  const BGS = [['grid', 'Grid'], ['dark', 'Dark'], ['light', 'Light']];
  let bgI = 0; try { bgI = Math.max(0, BGS.findIndex((b) => b[0] === localStorage.getItem('fs-canvas-bg'))); } catch { /* storage unavailable */ }
  const paintBg = () => { const [k, l] = BGS[bgI]; $('#canvas-host').dataset.bg = k; $('#b-bg').textContent = `Backdrop: ${l}`; try { localStorage.setItem('fs-canvas-bg', k); } catch { /* ignore */ } };
  $('#b-bg').onclick = () => { bgI = (bgI + 1) % BGS.length; paintBg(); };
  paintBg();
  $('#b-save').onclick = () => ED.save();
  $('#b-export').onclick = () => ED.exportDialog();
  $('#b-preview').onclick = () => { document.querySelector('#right-tabs [data-r="preview"]').click(); };
  const refreshHist = () => { $('#b-undo').disabled = !ED.canUndo(); $('#b-redo').disabled = !ED.canRedo(); };
  ED.on('history', refreshHist); ED.on('section', refreshHist); refreshHist();
  window.addEventListener('resize', () => { if (ED.fit) ED.zoomFit(); });
  window.addEventListener('beforeunload', (e) => { if (ED.dirty && !ED.readOnly) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (document.hidden && ED.dirty && !ED.readOnly) ED.save({ auto: true }); });

  // ---- share / publish
  $('#b-share').onclick = () => {
    const me = FS.state.me.user; const link = `${location.origin}/editor/${pid}`;
    const m = FS.modal(`<h2>Share</h2><div class="stack"><div><label class="f">Project visibility</label><select id="sh-vis"><option value="private">Private - only me</option><option value="unlisted">Anyone with the link can view and copy it</option><option value="public">Public</option></select></div><div class="row"><input type="text" id="sh-link" readonly value="${esc(link)}"><button class="btn sm" id="sh-copy">Copy</button></div>
      <hr style="border:none;border-top:1px solid var(--line);width:100%"><h3 style="margin:0">Publish to the community gallery</h3>${me.isGuest ? '<div class="alert warn small">Sign in with Discord or Roblox to publish. Guests can design and export freely.</div>' : `<div><label class="f">Title</label><input type="text" id="pb-t" maxlength="80" value="${esc($('#proj-name').value)}"></div><div class="row"><div class="grow"><label class="f">Category</label><select id="pb-c">${['Police', 'Sheriff', 'State Trooper', 'Highway Patrol', 'Fire Department', 'EMS', 'Ambulance', 'Security', 'Civilian', 'Custom Departments'].map((c) => `<option>${c}</option>`).join('')}</select></div><div class="grow"><label class="f">Department</label><input type="text" id="pb-d" maxlength="60" placeholder="e.g. Liberty County SO"></div></div><div><label class="f">Description</label><textarea id="pb-x" rows="2" maxlength="1000"></textarea></div><button class="btn primary" id="pb-go">Publish snapshot</button><div class="small dim">Publishing shares an editable snapshot others can open and remix. Don't publish artwork you don't have the rights to.</div>`}</div>`);
    $('#sh-vis', m.el).value = ED.meta.visibility;
    $('#sh-vis', m.el).onchange = async (e) => { try { if (e.target.value !== 'private' && FS.state.me.user.isGuest) { e.target.value = 'private'; throw new Error('Sign in with Discord or Roblox to share projects.'); } const r = await FS.api(`/api/projects/${pid}`, { method: 'PUT', json: { visibility: e.target.value } }); ED.rev = r.rev; ED.meta.visibility = e.target.value; FS.toast('Visibility updated', 'ok'); } catch (er) { FS.toast(er.message, 'err'); } };
    $('#sh-copy', m.el).onclick = () => { navigator.clipboard && navigator.clipboard.writeText(link).then(() => FS.toast('Link copied', 'ok')); };
    if ($('#pb-go', m.el)) $('#pb-go', m.el).onclick = async () => {
      try { ED.storeActive(); await ED.save(); const comp = await ED.renderComposite(ED.data.sectionOrder.find((k) => ED.data.sections[k].role === 'left') || ED.data.activeSection, 800);
        const d = await FS.api('/api/community/designs', { method: 'POST', json: { projectId: pid, title: $('#pb-t', m.el).value, category: $('#pb-c', m.el).value, department: $('#pb-d', m.el).value, description: $('#pb-x', m.el).value, thumbnail: comp.toDataURL('image/png') } });
        m.close(); FS.toast('Published!', 'ok'); window.open(`/design/${d.design.id}`, '_blank'); } catch (er) { FS.toast(er.message, 'err'); }
    };
  };

  // ---- keyboard
  let spaceDown = false; const stage = $('#stage');
  const typing = () => { const t = document.activeElement; const a = ED.active(); return (t && /INPUT|TEXTAREA|SELECT/.test(t.tagName)) || (a && a.isEditing); };
  document.addEventListener('keydown', (e) => {
    if (typing()) return; const k = e.key.toLowerCase(); const mod = e.ctrlKey || e.metaKey;
    if (e.code === 'Space') { spaceDown = true; stage.classList.add('panning'); e.preventDefault(); return; }
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? ED.redo() : ED.undo(); }
    else if (mod && k === 'y') { e.preventDefault(); ED.redo(); }
    else if (mod && k === 'c') { ED.copy(); } else if (mod && k === 'v') { e.preventDefault(); ED.paste(); }
    else if (mod && k === 'd') { e.preventDefault(); ED.duplicate(); }
    else if (mod && k === 'g') { e.preventDefault(); e.shiftKey ? ED.ungroup() : ED.group(); }
    else if (mod && k === 'a') { e.preventDefault(); ED.selectAll(); }
    else if (mod && k === 's') { e.preventDefault(); ED.save(); }
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); ED.remove(); }
    else if (k === 'escape') { ED.canvas.discardActiveObject(); ED.canvas.requestRenderAll(); }
    else if (k.startsWith('arrow')) { e.preventDefault(); const st = e.shiftKey ? 10 : 1; ED.nudge(k === 'arrowleft' ? -st : k === 'arrowright' ? st : 0, k === 'arrowup' ? -st : k === 'arrowdown' ? st : 0); }
  });
  document.addEventListener('keyup', (e) => { if (e.code === 'Space') { spaceDown = false; stage.classList.remove('panning'); } });

  // pan with space+drag, zoom with ctrl+wheel
  let pan = null;
  stage.addEventListener('mousedown', (e) => { if (spaceDown || e.button === 1) { pan = { x: e.clientX, y: e.clientY, sl: stage.scrollLeft, st: stage.scrollTop }; e.preventDefault(); e.stopPropagation(); } }, true);
  window.addEventListener('mousemove', (e) => { if (pan) { stage.scrollLeft = pan.sl - (e.clientX - pan.x); stage.scrollTop = pan.st - (e.clientY - pan.y); } });
  window.addEventListener('mouseup', () => { pan = null; });
  stage.addEventListener('wheel', (e) => { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); ED.setZoom(ED.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); }, { passive: false });

  // drag & drop files straight onto the canvas
  stage.addEventListener('dragover', (e) => e.preventDefault());
  stage.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files.length) ED.uploadFiles(e.dataTransfer.files); });
  window.addEventListener('paste', (e) => { if (typing()) return; const f = [...(e.clipboardData ? e.clipboardData.files : [])].filter((x) => /^image\//.test(x.type)); if (f.length) ED.uploadFiles(f); });

  // context menu
  ED.on('contextmenu', (ev) => {
    document.querySelectorAll('.ctx').forEach((x) => x.remove()); const a = ED.active(); if (!a) return;
    const menu = document.createElement('div'); menu.className = 'ctx'; menu.style.left = ev.clientX + 'px'; menu.style.top = ev.clientY + 'px';
    const items = [['Copy', () => ED.copy()], ['Duplicate', () => ED.duplicate()], null, ['Bring to front', () => ED.order('front')], ['Send to back', () => ED.order('back')], null, a.type === 'activeSelection' ? ['Group', () => ED.group()] : null, a.type === 'group' ? ['Ungroup', () => ED.ungroup()] : null, [a.locked ? 'Unlock' : 'Lock', () => ED.setLocked(a, !a.locked)], null, ['Delete', () => ED.remove()]].filter((x, i, arr) => x || (arr[i - 1] && i < arr.length));
    menu.innerHTML = items.map((i, n) => (i ? `<button data-n="${n}">${i[0]}</button>` : '<hr>')).join('');
    menu.onclick = (e) => { const b = e.target.closest('[data-n]'); if (b) items[Number(b.dataset.n)][1](); menu.remove(); };
    document.body.appendChild(menu); setTimeout(() => document.addEventListener('mousedown', function h() { menu.remove(); document.removeEventListener('mousedown', h); }), 0);
  });
  ED.canvas.upperCanvasEl.addEventListener('contextmenu', (e) => e.preventDefault());

  ED.zoomFit();

  // arriving from the Presets page with ?preset=ID
  const presetId = new URLSearchParams(location.search).get('preset');
  if (presetId && !ED.readOnly) { history.replaceState(null, '', location.pathname); ED.applyPresetData((await FS.api(`/api/presets/${presetId}`)).preset.data, { confirmReplace: 'skip' }).then(() => FS.api(`/api/presets/${presetId}/use`, { method: 'POST' }).catch(() => {})).catch((e) => FS.toast(e.message, 'err')); }
})();
