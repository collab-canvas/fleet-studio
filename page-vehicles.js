(async function () {
  const esc = FS.esc; await FS.boot('vehicles'); const app = document.getElementById('app');
  const params = new URLSearchParams(location.search); let cat = params.get('category') || ''; let q = params.get('q') || '';
  app.innerHTML = `<div class="wrap page"><div class="page-head"><div><h1>Vehicles</h1><p class="muted" style="margin:6px 0 0">Choose a vehicle to open its livery template sections in the editor.</p></div><input type="search" id="q" placeholder="Search vehicles" style="max-width:300px" value="${esc(q)}"></div><div class="chips" id="cats" style="margin-bottom:20px"></div><div id="list"></div></div>`;
  let vehicles = []; let cats = [];
  try { [vehicles, cats] = await Promise.all([FS.api('/api/vehicles').then((d) => d.vehicles), FS.api('/api/categories').then((d) => d.categories)]); } catch (e) { FS.toast(e.message, 'err'); }
  const draw = () => {
    document.getElementById('cats').innerHTML = [{ category: '', count: vehicles.length }, ...cats].map((c) => `<span class="chip ${cat === c.category ? 'active' : ''}" data-c="${esc(c.category)}">${esc(c.category || 'All')} <span class="dim">${c.count}</span></span>`).join('');
    const ql = q.toLowerCase(); const list = vehicles.filter((v) => (!cat || v.category === cat) && (!ql || (v.name + ' ' + v.category).toLowerCase().includes(ql)));
    const el = document.getElementById('list');
    if (!vehicles.length) { el.innerHTML = `<div class="empty library-empty"><div class="le-ic">${FS.icon('car', 28)}</div><b>No vehicles are available yet</b><p class="small muted" id="lib-hint">Checking the template library...</p><div class="row" style="justify-content:center;gap:8px"><button class="btn sm" id="lib-retry">${FS.icon('refresh', 15)} Check again</button>${FS.perm('admin.overview') ? '<a class="btn sm primary" href="/admin">Open Admin</a>' : ''}</div></div>`; libStatus(); return; }
    if (!list.length) { el.innerHTML = '<div class="empty">No vehicles match your search.</div>'; return; }
    const groups = {}; list.forEach((v) => (groups[v.category] = groups[v.category] || []).push(v));
    el.innerHTML = Object.entries(groups).map(([g, vs]) => `<h3 style="margin:26px 0 12px">${esc(g)}</h3><div class="grid">${vs.map((v) => `<div class="tile" data-v="${esc(v.slug)}" style="cursor:pointer"><div class="thumb template-thumb">${v.previewUrl ? `<img loading="lazy" decoding="async" src="${v.previewUrl}" alt="${esc(v.name)} template preview">` : '<span class="nopv">No preview</span>'}</div><div class="meta"><b>${esc(v.name)}</b><div class="small muted">${v.sectionCount} section${v.sectionCount === 1 ? '' : 's'}: ${esc(v.sections.slice(0, 6).map((s) => s.label).join(', '))}${v.sections.length > 6 ? '…' : ''}</div><div class="row small dim" style="margin-top:6px"><span>${v.sections[0] ? v.sections[0].width + '×' + v.sections[0].height : ''}</span><span>template v${v.templateVersion}</span></div></div></div>`).join('')}</div>`).join('');
  };
  async function libStatus() {
    const h = document.getElementById('lib-hint'); if (!h) return;
    try { const s = await FS.api('/api/library-status'); h.textContent = s.hint || 'Vehicles exist but were not returned. Refresh the page.'; if (s.vehicles) { vehicles = (await FS.api('/api/vehicles')).vehicles; cats = (await FS.api('/api/categories')).categories; draw(); } }
    catch { h.textContent = 'The server could not be reached. Check your connection and try again.'; }
  }
  draw();
  document.addEventListener('click', (e) => { if (e.target.closest('#lib-retry')) { const h = document.getElementById('lib-hint'); if (h) h.textContent = 'Checking the template library...'; libStatus(); } });
  document.getElementById('q').oninput = (e) => { q = e.target.value; draw(); };
  document.addEventListener('click', async (e) => {
    const c = e.target.closest('[data-c]'); if (c) { cat = c.dataset.c; draw(); return; }
    const t = e.target.closest('[data-v]'); if (!t) return;
    t.style.opacity = '.6';
    try { location.href = `/editor/${await FS.startProject(t.dataset.v)}`; } catch (er) { t.style.opacity = ''; FS.toast(er.message, 'err'); }
  });
})();
