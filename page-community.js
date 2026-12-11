(async function () {
  const esc = FS.esc; await FS.boot('community'); const app = document.getElementById('app');
  const P = new URLSearchParams(location.search); const st = { q: P.get('q') || '', category: '', vehicle: P.get('vehicle') || '', department: '', sort: 'recent', favourites: false, offset: 0 };
  let vehicles = []; try { vehicles = (await FS.api('/api/vehicles')).vehicles; } catch { /* none */ }
  const CATS = ['Police', 'Sheriff', 'State Trooper', 'Highway Patrol', 'Fire Department', 'EMS', 'Ambulance', 'Security', 'Civilian', 'Custom Departments'];
  app.innerHTML = `<div class="wrap page"><div class="page-head"><div><h1>Community</h1><p class="muted" style="margin:6px 0 0">Liveries published by FleetStudio designers. Open any design in your own editor with Remix.</p></div></div>
    <div class="card" style="margin-bottom:20px"><div class="row wrap-r"><div class="grow" style="min-width:200px"><input type="search" id="q" placeholder="Search designs" value="${esc(st.q)}"></div><select id="cat" style="width:auto"><option value="">All categories</option>${CATS.map((c) => `<option>${c}</option>`).join('')}</select><select id="veh" style="width:auto"><option value="">All vehicles</option>${vehicles.map((v) => `<option value="${esc(v.slug)}">${esc(v.name)}</option>`).join('')}</select><input type="search" id="dep" placeholder="Department" style="width:160px"><select id="sort" style="width:auto"><option value="recent">Recently published</option><option value="popular">Most popular</option><option value="featured">Featured first</option></select><label class="small"><input type="checkbox" id="fav"> My favourites</label></div></div>
    <div id="list" class="grid"></div><div class="center" style="margin-top:24px"><button class="btn hidden" id="more">Load more</button></div></div>`;
  let loaded = []; let total = 0;
  const load = async (append) => {
    if (!append) { st.offset = 0; loaded = []; }
    const qs = new URLSearchParams({ q: st.q, category: st.category, vehicle: st.vehicle, department: st.department, sort: st.sort, offset: st.offset, limit: 24 }); if (st.favourites) qs.set('favourites', '1');
    try { const d = await FS.api('/api/community/designs?' + qs); loaded = loaded.concat(d.designs); total = d.total; } catch (e) { if (e.status === 401) { FS.toast('Sign in with Discord or Roblox to see favourites', 'err'); st.favourites = false; document.getElementById('fav').checked = false; } else FS.toast(e.message, 'err'); }
    document.getElementById('list').innerHTML = loaded.length ? loaded.map(FS.designTile).join('') : '<div class="empty" style="grid-column:1/-1">No designs found. Publish yours from the editor (Share > Publish).</div>';
    document.getElementById('more').classList.toggle('hidden', loaded.length >= total);
  };
  const debounce = (fn) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), 300); }; };
  document.getElementById('q').oninput = debounce((e) => { st.q = e.target.value; load(); });
  document.getElementById('dep').oninput = debounce((e) => { st.department = e.target.value; load(); });
  document.getElementById('cat').onchange = (e) => { st.category = e.target.value; load(); };
  document.getElementById('veh').value = st.vehicle;
  document.getElementById('veh').onchange = (e) => { st.vehicle = e.target.value; load(); };
  document.getElementById('sort').onchange = (e) => { st.sort = e.target.value; load(); };
  document.getElementById('fav').onchange = (e) => { st.favourites = e.target.checked; load(); };
  document.getElementById('more').onclick = () => { st.offset = loaded.length; load(true); };
  load();
})();
