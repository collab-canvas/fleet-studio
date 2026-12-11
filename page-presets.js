(async function () {
  const esc = FS.esc; await FS.boot('presets'); const app = document.getElementById('app'); const params = new URLSearchParams(location.search);
  const st = { q: params.get('q') || '', cat: params.get('category') || '', view: 'all' };
  app.innerHTML = `<div class="wrap page"><div class="page-head"><div><h1>Presets</h1><p class="muted" style="margin:6px 0 0">Editable starting points - every stripe, shape and text line stays a separate layer.</p></div><input type="search" id="q" placeholder="Search presets" style="max-width:300px" value="${esc(st.q)}"></div>
    <div class="tabs"><button data-v="all" class="active">All</button><button data-v="favourites">Favourites</button><button data-v="mine">My presets</button></div><div class="chips" id="cats" style="margin-bottom:20px"></div><div id="list" class="grid sm"></div></div>`;
  let data = { presets: [], categories: [] };
  const load = async () => { try { data = await FS.api('/api/presets' + (st.view === 'favourites' ? '?favourites=1' : st.view === 'mine' ? '?mine=1' : '')); } catch (e) { if (e.status === 401) FS.toast('Sign in to use this view', 'err'); data = { presets: [], categories: data.categories }; } draw(); };
  const draw = () => {
    document.getElementById('cats').innerHTML = ['', ...data.categories].map((c) => `<span class="chip ${st.cat === c ? 'active' : ''}" data-c="${esc(c)}">${esc(c || 'All')}</span>`).join('');
    const ql = st.q.toLowerCase(); const list = data.presets.filter((p) => (!st.cat || p.category === st.cat) && (!ql || (p.name + p.description + p.category).toLowerCase().includes(ql)));
    document.getElementById('list').innerHTML = list.length ? list.map((p) => `<div class="tile"><div class="thumb" data-pv="${p.id}"></div><div class="meta"><b>${esc(p.name)}</b><div class="small muted">${esc(p.category)} · ${p.isSystem ? 'FleetStudio' : 'by ' + esc(p.author || '?')}</div><div class="small dim" style="margin:4px 0 8px">${esc(p.description)}</div><div class="row gap-s"><button class="btn sm primary" data-use="${p.id}">Use on a vehicle</button><button class="btn sm icon" data-fav="${p.id}" title="Favourite">${FS.icon('star', 16, !!p.favourited)}</button>${p.mine ? `<button class="btn sm danger" data-del="${p.id}">Delete</button>` : `<button class="btn sm ghost" data-rep="${p.id}" title="Report" aria-label="Report">${FS.icon('flag', 15)}</button>`}</div></div></div>`).join('') : '<div class="empty" style="grid-column:1/-1">No presets here yet.</div>';
    document.querySelectorAll('[data-pv]').forEach(async (el) => { if (el.firstChild) return; try { const d = await FS.api(`/api/presets/${el.dataset.pv}`); const L = d.preset.data.sections.left || d.preset.data.sections.front || Object.values(d.preset.data.sections)[0] || []; el.innerHTML = presetSvg(L); } catch { /* optional */ } });
  };
  // lightweight SVG preview of a preset's layout (no canvas needed)
  function presetSvg(layout) {
    const W = 300; const H = 150; const parts = layout.map((o) => {
      const X = (v) => v * W; const Y = (v) => v * H; const op = o.opacity ?? 1; const rot = o.angle ? ` transform="rotate(${o.angle} ${X(o.x || o.cx || 0)} ${Y(o.y || o.cy || 0)})"` : '';
      if (o.type === 'rect') return `<rect x="${X(o.x)}" y="${Y(o.y)}" width="${X(o.w)}" height="${Y(o.h)}" fill="${esc(o.fill)}" opacity="${op}"${rot}/>`;
      if (o.type === 'ellipse') return `<ellipse cx="${X(o.x + o.w / 2)}" cy="${Y(o.y + o.h / 2)}" rx="${X(o.w / 2)}" ry="${Y(o.h / 2)}" fill="${esc(o.fill)}" ${o.stroke ? `stroke="${esc(o.stroke)}" stroke-width="${(o.strokeWidth || 0) * H}"` : ''}/>`;
      if (o.type === 'polygon') return `<polygon points="${o.points.map((p) => `${X(p[0])},${Y(p[1])}`).join(' ')}" fill="${esc(o.fill)}" opacity="${op}"/>`;
      if (o.type === 'line') return `<line x1="${X(o.x1)}" y1="${Y(o.y1)}" x2="${X(o.x2)}" y2="${Y(o.y2)}" stroke="${esc(o.stroke)}" stroke-width="${o.strokeWidth * H}"/>`;
      if (o.type === 'text') return `<text x="${X(o.cx)}" y="${Y(o.cy)}" text-anchor="middle" dominant-baseline="middle" font-family="${esc(o.font)},sans-serif" font-weight="${o.bold ? 700 : 400}" font-size="${o.size * H}" fill="${esc(o.fill)}" letter-spacing="${(o.spacing || 0) / 100}">${esc(o.text)}</text>`;
      return '';
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:100%" preserveAspectRatio="xMidYMid slice"><clipPath id="c"><rect width="${W}" height="${H}"/></clipPath><g clip-path="url(#c)">${parts}</g></svg>`;
  }
  document.addEventListener('click', async (e) => {
    const v = e.target.closest('.tabs [data-v]'); if (v) { st.view = v.dataset.v; document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b === v)); return load(); }
    const c = e.target.closest('[data-c]'); if (c) { st.cat = c.dataset.c; return draw(); }
    const f = e.target.closest('[data-fav]'); if (f) { try { const r = await FS.api('/api/favourites', { method: 'POST', json: { type: 'preset', id: f.dataset.fav } }); f.innerHTML = FS.icon('star', 16, !!r.favourited); } catch (er) { FS.toast(er.status === 403 || er.status === 401 ? 'Sign in with Discord or Roblox to favourite' : er.message, 'err'); } return; }
    const d = e.target.closest('[data-del]'); if (d) { if (await FS.confirm('Delete this preset?', 'Delete', true)) { await FS.api(`/api/presets/${d.dataset.del}`, { method: 'DELETE' }); load(); } return; }
    const r = e.target.closest('[data-rep]'); if (r) { report('preset', r.dataset.rep); return; }
    const u = e.target.closest('[data-use]'); if (u) pickVehicle(u.dataset.use);
  });
  document.getElementById('q').oninput = (e) => { st.q = e.target.value; draw(); };
  async function pickVehicle(presetId) {
    const vs = (await FS.api('/api/vehicles')).vehicles;
    const m = FS.modal(`<h2>Choose a vehicle</h2><input type="search" id="pv-q" placeholder="Search vehicles"><div id="pv-l" style="margin-top:10px;max-height:50vh;overflow:auto"></div>`);
    const draw2 = () => { const q = m.el.querySelector('#pv-q').value.toLowerCase(); m.el.querySelector('#pv-l').innerHTML = vs.filter((v) => (v.name + v.category).toLowerCase().includes(q)).map((v) => `<div class="list-item" data-s="${esc(v.slug)}"><div class="grow"><b>${esc(v.name)}</b><div class="small dim">${esc(v.category)} · ${v.sectionCount} sections</div></div></div>`).join('') || '<div class="empty small">No vehicles available yet.</div>'; };
    draw2(); m.el.querySelector('#pv-q').oninput = draw2;
    m.el.addEventListener('click', async (e) => { const it = e.target.closest('[data-s]'); if (!it) return; try { const pid = await FS.startProject(it.dataset.s); location.href = `/editor/${pid}?preset=${presetId}`; } catch (er) { FS.toast(er.message, 'err'); } });
  }
  async function report(type, id) {
    if (!FS.state.me.user || FS.state.me.user.isGuest) return FS.toast('Sign in with Discord or Roblox to report', 'err');
    const reasons = (await FS.api('/api/report-reasons')).reasons;
    const m = FS.modal(`<h2>Report</h2><select id="rr">${reasons.map((r) => `<option>${esc(r)}</option>`).join('')}</select><textarea id="rd" rows="3" placeholder="Details (optional)" style="margin-top:8px" maxlength="1000"></textarea><div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">Send report</button></div>`);
    m.el.addEventListener('click', async (e) => { const x = e.target.closest('[data-x]'); if (!x) return; const reason = m.el.querySelector('#rr').value; const details = m.el.querySelector('#rd').value; m.close(); if (x.dataset.x === 'yes') { try { await FS.api('/api/reports', { method: 'POST', json: { targetType: type, targetId: id, reason, details } }); FS.toast('Thanks - a moderator will review it', 'ok'); } catch (er) { FS.toast(er.message, 'err'); } } });
  }
  load();
})();
