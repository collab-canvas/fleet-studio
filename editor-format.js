/* Automatic formatting, presets, mirroring, vehicle switching */
(function () {
  const esc = FS.esc; const $ = (s, r = document) => r.querySelector(s);

  // ---- helpers for editing non-active sections via an offscreen canvas
  ED.reloadActive = async () => { const k = ED.activeKey; ED.activeKey = null; await ED.loadSection(k); ED.commit(); ED.renderTabs(); };
  /** build(tmp) adds fabric objects (in native section coordinates). Result is appended to (or replaces) the section data. */
  ED.editSection = async (key, build, { replace = false } = {}) => {
    const s = ED.data.sections[key];
    const tmp = new fabric.StaticCanvas(null, { width: s.width, height: s.height });
    await build(tmp, s);
    const out = tmp.toJSON(ED.PROPS).objects; tmp.dispose();
    s.canvas.objects = replace ? out : [...s.canvas.objects, ...out];
    if (key !== ED.activeKey) { ED.histories[key] = null; ED.histIdx[key] = 0; }
    return out.length;
  };
  const loadImg = (url) => new Promise((res, rej) => fabric.Image.fromURL(url, (i) => (i && i.width ? res(i) : rej(new Error('Image failed to load'))), { crossOrigin: 'anonymous' }));

  // ------------------------------------------------------------------ presets
  const el = (o, b) => {
    const X = (v) => b.x + v * b.w; const Y = (v) => b.y + v * b.h; const common = { name: o.name, opacity: o.opacity ?? 1, angle: o.angle || 0, strokeUniform: true };
    switch (o.type) {
      case 'rect': return new fabric.Rect({ ...common, left: X(o.x), top: Y(o.y), width: o.w * b.w, height: o.h * b.h, fill: o.fill });
      case 'ellipse': return new fabric.Ellipse({ ...common, left: X(o.x), top: Y(o.y), rx: o.w * b.w / 2, ry: o.h * b.h / 2, fill: o.fill, stroke: o.stroke, strokeWidth: (o.strokeWidth || 0) * b.h });
      case 'polygon': return new fabric.Polygon(o.points.map(([px, py]) => ({ x: X(px), y: Y(py) })), { ...common, fill: o.fill });
      case 'line': return new fabric.Line([X(o.x1), Y(o.y1), X(o.x2), Y(o.y2)], { ...common, stroke: o.stroke, strokeWidth: o.strokeWidth * b.h });
      case 'text': return new fabric.IText(o.text, { ...common, left: X(o.cx), top: Y(o.cy), originX: 'center', originY: 'center', fontSize: Math.max(6, o.size * b.h), fontFamily: o.font || 'Arial', fontWeight: o.bold ? '700' : '400', fill: o.fill, charSpacing: o.spacing || 0, textAlign: 'center' });
      default: return null;
    }
  };
  const baseOnly = (sections) => { for (const r of Object.values(sections)) { const base = (r || []).filter((o) => o.name === 'Base colour'); if (base.length) return base; } return []; };

  ED.applyPresetData = async (data, { confirmReplace = false } = {}) => {
    ED.storeActive();
    const hasWork = Object.values(ED.data.sections).some((s) => s.canvas.objects.length);
    let replace = true;
    if (hasWork && confirmReplace !== 'skip') {
      const choice = await new Promise((res) => { const m = FS.modal(`<h2>Apply to this project?</h2><p class="muted">Your project already has artwork.</p><div class="stack"><button class="btn primary" data-x="replace">Replace existing artwork</button><button class="btn" data-x="add">Add on top of existing artwork</button><button class="btn ghost" data-x="no">Cancel</button></div>`); m.el.addEventListener('click', (e) => { const b = e.target.closest('[data-x]'); if (b) { m.close(); res(b.dataset.x); } }); });
      if (choice === 'no') return false; replace = choice === 'replace';
    }
    const seenRole = {}; const need = new Set();
    JSON.stringify(data.sections).match(/"fontFamily"/); // (no-op, keeps data shape explicit)
    for (const k of ED.data.sectionOrder) (data.sections[ED.data.sections[k].role] || []).forEach((o) => o.font && need.add(o.font));
    await Promise.all([...need].map((f) => ED.ensureFont(f)));
    let count = 0;
    for (const k of ED.data.sectionOrder) {
      const sec = ED.data.sections[k]; const role = sec.role; const first = !seenRole[role]; seenRole[role] = true;
      let layout = first ? (data.sections[role] || (role === 'right' ? data.sections.left : null) || null) : null;
      if (!layout) layout = baseOnly(data.sections);
      const b = ED.bbox(k);
      count += await ED.editSection(k, async (tmp) => { for (const o of layout) { const f = el(o, b); if (f) tmp.add(f); } }, { replace });
    }
    ED.dirty = true; await ED.reloadActive(); ED.markDirty(); ED.renderPanel(); FS.toast(`Applied - ${count} editable elements added`, 'ok'); return true;
  };

  ED.applyPresetById = async (id) => {
    try { const d = await FS.api(`/api/presets/${id}`); const ok = await ED.applyPresetData(d.preset.data, { confirmReplace: true }); if (ok) FS.api(`/api/presets/${id}/use`, { method: 'POST' }).catch(() => {}); } catch (e) { FS.toast(e.message, 'err'); }
  };

  ED.renderPresetPreview = async (data) => {
    const W = 600; const H = 300; const tmp = new fabric.StaticCanvas(null, { width: W, height: H, backgroundColor: '#1b2430' });
    const layout = data.sections.left || data.sections.front || Object.values(data.sections)[0] || [];
    for (const o of layout) if (o.font) await ED.ensureFont(o.font);
    layout.forEach((o) => { const f = el(o, { x: 0, y: 0, w: W, h: H }); if (f) tmp.add(f); });
    tmp.renderAll(); const img = new Image(); img.src = tmp.toDataURL({ format: 'png', multiplier: 0.35 }); tmp.dispose(); img.style.cssText = 'width:100%;height:100%;object-fit:contain'; return img;
  };

  // -------- save the current design as a preset (relative layout)
  const q = (n) => Math.round(n * 10000) / 10000;
  function toElements(obj, b) {
    const m = obj.calcTransformMatrix(); const P = (x, y) => fabric.util.transformPoint({ x, y }, m); const rel = (p) => [q((p.x - b.x) / b.w), q((p.y - b.y) / b.h)];
    const dec = fabric.util.qrDecompose(m); const out = []; const col = (c) => (typeof c === 'string' ? c : (c && c.colorStops && c.colorStops[0].color) || '#ffffff');
    const hex = (c) => { try { return '#' + new fabric.Color(col(c)).toHex(); } catch { return '#ffffff'; } };
    const base = { name: obj.name ? String(obj.name).slice(0, 40) : undefined, opacity: obj.opacity };
    if (obj.type === 'group') { obj.getObjects().forEach((c) => out.push(...toElements(c, b))); return out; }
    if (obj.type === 'rect') { const w = obj.width / 2; const h = obj.height / 2; out.push({ ...base, type: 'polygon', points: [P(-w, -h), P(w, -h), P(w, h), P(-w, h)].map(rel), fill: hex(obj.fill) }); }
    else if (obj.type === 'polygon') { const po = obj.pathOffset || { x: 0, y: 0 }; out.push({ ...base, type: 'polygon', points: obj.points.map((p) => rel(P(p.x - po.x, p.y - po.y))), fill: hex(obj.fill) }); }
    else if (obj.type === 'ellipse' || obj.type === 'circle') { const rx = (obj.rx || obj.radius) * dec.scaleX; const ry = (obj.ry || obj.radius) * dec.scaleY; const c = P(0, 0); out.push({ ...base, type: 'ellipse', x: q((c.x - rx - b.x) / b.w), y: q((c.y - ry - b.y) / b.h), w: q(2 * rx / b.w), h: q(2 * ry / b.h), fill: hex(obj.fill), stroke: typeof obj.stroke === 'string' ? hex(obj.stroke) : undefined, strokeWidth: q((obj.strokeWidth || 0) / b.h) }); }
    else if (/text/i.test(obj.type)) { const c = P(0, 0); out.push({ ...base, type: 'text', cx: q((c.x - b.x) / b.w), cy: q((c.y - b.y) / b.h), size: q(obj.fontSize * dec.scaleY / b.h), text: String(obj.text).slice(0, 40), fill: hex(obj.fill), font: obj.fontFamily, bold: obj.fontWeight === '700' || obj.fontWeight === 'bold', angle: Math.round(dec.angle) || undefined, spacing: obj.charSpacing || undefined }); }
    else if (obj.type === 'line') { const lp = obj.calcLinePoints(); const a = rel(P(lp.x1, lp.y1)); const c = rel(P(lp.x2, lp.y2)); out.push({ ...base, type: 'line', x1: a[0], y1: a[1], x2: c[0], y2: c[1], stroke: hex(obj.stroke), strokeWidth: q(obj.strokeWidth * dec.scaleX / b.h) }); }
    return out;
  }
  ED.savePresetDialog = () => {
    ED.storeActive(); const me = FS.state.me;
    if (!me.user || me.user.isGuest) return FS.toast('Sign in with Discord or Roblox to save presets', 'err');
    const m = FS.modal(`<h2>Save as preset</h2><p class="muted small">Saves editable shapes, stripes and text as a layout that works on any vehicle. Images and complex paths cannot be stored in presets and are skipped.</p><div class="stack"><div><label class="f">Name</label><input type="text" id="sp-n" maxlength="60" value="${esc(FS.$('#proj-name').value)}"></div><div><label class="f">Category</label><select id="sp-c">${['Police', 'Sheriff', 'State Trooper', 'Highway Patrol', 'Fire Department', 'EMS', 'Ambulance', 'Security', 'Civilian', 'Custom Departments'].map((c) => `<option>${c}</option>`).join('')}</select></div><div><label class="f">Description</label><input type="text" id="sp-d" maxlength="300"></div><div><label class="f">Visibility</label><select id="sp-v"><option value="private">Only me</option><option value="public">Publish to everyone</option></select></div></div><div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">Save preset</button></div>`);
    m.el.addEventListener('click', async (e) => {
      const bt = e.target.closest('[data-x]'); if (!bt) return; if (bt.dataset.x === 'no') return m.close();
      const sections = {}; let skipped = 0; const seen = {};
      for (const k of ED.data.sectionOrder) {
        const s = ED.data.sections[k]; if (seen[s.role]) continue; seen[s.role] = true;
        const tmp = new fabric.StaticCanvas(null, { width: s.width, height: s.height });
        await ED.preloadFontsIn(s.canvas.objects); await new Promise((r) => tmp.loadFromJSON({ objects: JSON.parse(JSON.stringify(s.canvas.objects)) }, r));
        const list = []; tmp.getObjects().forEach((o) => { const r = toElements(o, ED.bbox(k)); if (!r.length) skipped++; list.push(...r); }); tmp.dispose();
        if (list.length) sections[s.role] = list.map((o) => JSON.parse(JSON.stringify(o)));
      }
      if (!Object.keys(sections).length) return FS.toast('Nothing to save - add shapes, stripes or text first', 'err');
      try { await FS.api('/api/presets', { method: 'POST', json: { name: $('#sp-n', m.el).value, category: $('#sp-c', m.el).value, description: $('#sp-d', m.el).value, visibility: $('#sp-v', m.el).value, data: { version: 1, sections } } }); m.close(); ED.panelState.presetCache = null; FS.toast(skipped ? `Preset saved (${skipped} image/path layer${skipped === 1 ? '' : 's'} skipped)` : 'Preset saved', 'ok'); if (ED.panelState.tab === 'presets') ED.renderPanel(); } catch (er) { FS.toast(er.message, 'err'); }
    });
  };

  // ------------------------------------------------------------------ mirror / copy between sections
  const OPP = { left: 'right', right: 'left' };
  ED.mirrorActive = async () => {
    const s = ED.section(); const opp = OPP[s.role]; if (!opp) return FS.toast('Mirroring works on left and right sections', 'err');
    const num = (x) => Number((x.label.match(/(\d+)\s*$/) || [0, 0])[1]);
    const target = ED.data.sectionOrder.find((k) => ED.data.sections[k].role === opp && num(ED.data.sections[k]) === num(s)) || ED.data.sectionOrder.find((k) => ED.data.sections[k].role === opp);
    if (!target) return FS.toast(`This vehicle has no ${opp} section`, 'err');
    if (!ED.canvas.getObjects().length) return FS.toast('Nothing to mirror yet', 'err');
    if (ED.objectCount(target) && !(await FS.confirm(`Replace the artwork on "${ED.data.sections[target].label}" with a mirrored copy?`, 'Replace', true))) return;
    const n = await ED.copyToSection(target, { mirror: true, replace: true }); FS.toast(`Mirrored ${n} objects onto ${ED.data.sections[target].label}`, 'ok'); ED.renderTabs(); ED.renderPanel();
  };
  ED.copyDialog = () => {
    const others = ED.data.sectionOrder.filter((k) => k !== ED.activeKey);
    if (!others.length) return FS.toast('This vehicle has only one section', 'err');
    const m = FS.modal(`<h2>Copy artwork to other sections</h2><div class="stack">${others.map((k) => `<label><input type="checkbox" value="${esc(k)}"> ${esc(ED.data.sections[k].label)} <span class="dim small">(${ED.objectCount(k)} objects)</span></label>`).join('')}<label><input type="checkbox" id="cp-m"> Mirror horizontally (text keeps reading correctly)</label><label><input type="checkbox" id="cp-r" checked> Replace existing artwork (otherwise add on top)</label></div><div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">Copy</button></div>`);
    m.el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-x]'); if (!b) return; if (b.dataset.x === 'no') return m.close();
      const keys = [...m.el.querySelectorAll('input[type=checkbox][value]:checked')].map((i) => i.value); if (!keys.length) return FS.toast('Choose at least one section', 'err');
      const mir = $('#cp-m', m.el).checked; const rep = $('#cp-r', m.el).checked; m.close();
      for (const k of keys) await ED.copyToSection(k, { mirror: mir, replace: rep }); FS.toast(`Copied to ${keys.length} section${keys.length === 1 ? '' : 's'}`, 'ok'); ED.renderTabs(); ED.renderPanel();
    });
  };

  // ------------------------------------------------------------------ move to a different vehicle
  ED.changeVehicleDialog = async () => {
    const d = await FS.api('/api/vehicles'); const cur = ED.vehicle && ED.vehicle.slug;
    const m = FS.modal(`<h2>Move design to another vehicle</h2><p class="muted small">Creates a new project on the chosen vehicle. Artwork is carried across by section type (left, right, front, back, top) and rescaled to each template's content area. Your current project is kept as it is.</p><input type="search" id="cv-q" placeholder="Search vehicles"><div id="cv-list" style="margin-top:10px;max-height:46vh;overflow:auto"></div>`);
    const draw = () => { const qv = $('#cv-q', m.el).value.toLowerCase(); $('#cv-list', m.el).innerHTML = d.vehicles.filter((v) => v.slug !== cur && (v.name + v.category).toLowerCase().includes(qv)).map((v) => `<div class="list-item" data-v="${esc(v.slug)}"><div class="sq">${v.previewUrl ? `<img src="${v.previewUrl}" alt="">` : ''}</div><div class="grow"><b>${esc(v.name)}</b><div class="small dim">${esc(v.category)} · ${v.sectionCount} sections</div></div></div>`).join('') || '<div class="empty small">No other vehicles.</div>'; };
    draw(); $('#cv-q', m.el).oninput = draw;
    m.el.addEventListener('click', async (e) => {
      const it = e.target.closest('[data-v]'); if (!it) return; m.close();
      try {
        ED.storeActive(); await ED.save();
        const created = await FS.api('/api/projects', { method: 'POST', json: { vehicleSlug: it.dataset.v, name: `${FS.$('#proj-name').value} (${d.vehicles.find((v) => v.slug === it.dataset.v).name})` } });
        const nd = created.project.data; const used = {}; let moved = 0;
        for (const nk of nd.sectionOrder) {
          const ns = nd.sections[nk]; const same = ED.data.sectionOrder.filter((k) => ED.data.sections[k].role === ns.role);
          const idx = (used[ns.role] = (used[ns.role] || 0) + 1) - 1; const srcKey = same[idx] || same[0]; if (!srcKey) continue;
          const src = ED.data.sections[srcKey]; if (!src.canvas.objects.length) continue;
          const tmp = new fabric.StaticCanvas(null, { width: ns.width, height: ns.height }); await ED.preloadFontsIn(src.canvas.objects);
          await new Promise((r) => tmp.loadFromJSON({ objects: JSON.parse(JSON.stringify(src.canvas.objects)) }, r));
          const sb = src.bbox && src.bbox.w ? src.bbox : { x: 0, y: 0, w: src.width, h: src.height }; const db = ns.bbox && ns.bbox.w ? ns.bbox : { x: 0, y: 0, w: ns.width, h: ns.height };
          tmp.getObjects().forEach((o) => ED.mapObject(o, sb, db, false, ns.width)); ns.canvas.objects = tmp.toJSON(ED.PROPS).objects; moved += ns.canvas.objects.length; tmp.dispose();
        }
        await FS.api(`/api/projects/${created.project.id}`, { method: 'PUT', json: { data: nd, rev: created.project.rev } });
        FS.toast(`Moved ${moved} objects to the new vehicle`, 'ok'); location.href = `/editor/${created.project.id}`;
      } catch (er) { FS.toast(er.message, 'err'); }
    });
  };

  // ------------------------------------------------------------------ automatic formatting
  const ROLE_DEFAULT_MIRROR = { right: true };
  ED.formatDialog = async (mode) => {
    if (!FS.state.me.user) await FS.ensureSession();
    let uploads = []; try { uploads = (await FS.api('/api/uploads')).uploads; } catch { /* none */ }
    let chosen = null; let analysis = null;
    const secList = ED.data.sectionOrder.map((k) => ED.data.sections[k]).map((s, i) => ({ key: ED.data.sectionOrder[i], ...s }));
    const isLogo = mode === 'logo';
    const m = FS.modal(`<h2>${isLogo ? 'Place a logo automatically' : 'Auto-format artwork'}</h2>
      <p class="small muted">${isLogo ? 'Pick your logo and the markings you want. FleetStudio positions them using each section\'s detected content area. Everything lands as normal editable layers.' : 'Choose artwork and how it should be fitted. Placement uses each template\'s detected content area (shown as a heuristic - check the result).'}</p>
      <div class="dropzone" id="fd-drop">Drop an image here or click to choose (PNG, JPG, SVG)</div><input type="file" id="fd-file" accept="image/png,image/jpeg,image/svg+xml" class="hidden">
      <div id="fd-ups" class="lib-grid" style="margin-top:10px">${uploads.slice(0, 12).map((u) => `<div class="lib-item" data-u="${u.id}"><img src="${u.url}" alt=""></div>`).join('')}</div>
      <div id="fd-chosen" class="small" style="margin:10px 0"></div>
      <div id="fd-opts" class="hidden"></div>
      <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-x="no">Cancel</button><button class="btn primary" id="fd-go" disabled>Apply</button></div>`);
    const root = m.el;
    const choose = async (u) => {
      chosen = u; root.querySelectorAll('[data-u]').forEach((x) => x.style.borderColor = x.dataset.u === u.id ? 'var(--teal)' : '');
      try { analysis = (await FS.api('/api/format/analyze', { method: 'POST', json: { uploadId: u.id } })).analysis; } catch (e) { return FS.toast(e.message, 'err'); }
      $('#fd-chosen', root).innerHTML = `<b>${esc(u.name || 'Artwork')}</b> · ${analysis.width}×${analysis.height}px · ${analysis.hasAlpha ? 'has transparency (preserved)' : 'no transparency'}`;
      renderOpts(); $('#fd-go', root).disabled = false;
    };
    const doUpload = async (f) => { try { const d = await FS.api(`/api/uploads?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: await f.arrayBuffer(), headers: { 'Content-Type': 'application/octet-stream' } }); ED.panelState.uploads = null; uploads.unshift({ ...d.upload }); $('#fd-ups', root).insertAdjacentHTML('afterbegin', `<div class="lib-item" data-u="${d.upload.id}"><img src="${d.upload.url}" alt=""></div>`); choose(d.upload); } catch (e) { FS.toast(e.message, 'err'); } };
    $('#fd-drop', root).onclick = () => $('#fd-file', root).click(); $('#fd-file', root).onchange = (e) => e.target.files[0] && doUpload(e.target.files[0]);
    $('#fd-drop', root).ondragover = (e) => e.preventDefault(); $('#fd-drop', root).ondrop = (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) doUpload(e.dataTransfer.files[0]); };
    root.addEventListener('click', (e) => { const x = e.target.closest('[data-u]'); if (x) choose(uploads.find((u) => u.id === x.dataset.u)); if (e.target.closest('[data-x="no"]')) m.close(); });

    const renderOpts = () => {
      const o = $('#fd-opts', root); o.classList.remove('hidden');
      const secChecks = secList.map((s) => `<label style="display:block"><input type="checkbox" class="fd-sec" value="${esc(s.key)}" ${['left', 'right', 'front', 'back', 'top'].includes(s.role) || !isLogo ? 'checked' : ''}> ${esc(s.label)} <span class="dim small">${s.role}</span></label>`).join('');
      o.innerHTML = (isLogo ? `<div class="prop-group"><b>Markings to add</b><div class="stack" style="gap:6px">
          <label><input type="checkbox" id="lg-door" checked> Door logos (left &amp; right sections)</label>
          <label><input type="checkbox" id="lg-roof" checked> Roof marking (top sections)</label>
          <label><input type="checkbox" id="lg-end"> Small logo on front / rear</label>
          <label><input type="checkbox" id="lg-name" checked> Department name <input type="text" id="lg-nametxt" value="POLICE" maxlength="30" style="width:160px;display:inline-block;margin-left:6px"></label>
          <label><input type="checkbox" id="lg-unit"> Unit number <input type="text" id="lg-unittxt" value="01" maxlength="6" style="width:80px;display:inline-block;margin-left:6px"></label>
          <label><input type="checkbox" id="lg-stripe"> Vehicle stripe <input type="color" id="lg-stripec" value="#14307a" style="vertical-align:middle;margin-left:6px"></label>
          <label><input type="checkbox" id="lg-rear"> Rear emergency chevrons <input type="color" id="lg-rearc" value="#c1121f" style="vertical-align:middle;margin-left:6px"></label></div></div>`
        : `<div class="prop-group"><b>How should it be fitted?</b><select id="fm-mode"><option value="same">Same artwork on each selected section</option><option value="split">Split artwork across the selected sections in order</option></select>
          <div class="fields" style="margin-top:8px"><div><label>Fit</label><select id="fm-fit"><option value="contain">Contain (whole image visible)</option><option value="cover">Cover (crop to the content area)</option></select></div><div><label>Safe margin %</label><input type="number" id="fm-margin" value="4" min="0" max="40"></div></div>
          <div id="fm-splitrow" class="fields hidden" style="margin-top:8px"><div><label>Columns</label><input type="number" id="fm-cols" value="${Math.max(2, secList.length)}" min="1" max="8"></div><div><label>Rows</label><input type="number" id="fm-rows" value="1" min="1" max="8"></div></div>
          <label style="display:block;margin-top:8px"><input type="checkbox" id="fm-mirror" checked> Mirror the artwork on right-side sections</label>
          ${analysis && analysis.hasAlpha && (analysis.trim.w < analysis.width || analysis.trim.h < analysis.height) ? '<label style="display:block"><input type="checkbox" id="fm-trim" checked> Trim empty transparent padding first</label>' : ''}
          <label style="display:block"><input type="checkbox" id="fm-replace"> Replace existing artwork on those sections</label></div>`)
        + `<div class="prop-group"><b>Sections</b>${secChecks}</div>`;
      const mode = $('#fm-mode', root); if (mode) mode.onchange = () => $('#fm-splitrow', root).classList.toggle('hidden', mode.value !== 'split');
    };

    $('#fd-go', root).onclick = async () => {
      const btn = $('#fd-go', root); btn.disabled = true; btn.textContent = 'Working…';
      try {
        const keys = [...root.querySelectorAll('.fd-sec:checked')].map((i) => i.value); if (!keys.length) throw new Error('Choose at least one section');
        ED.storeActive(); let touched = 0;
        if (isLogo) touched = await applyLogo(root, keys, chosen); else touched = await applyFormat(root, keys, chosen, analysis);
        m.close(); await ED.reloadActive(); ED.markDirty(); ED.renderPanel(); FS.toast(`Placed artwork on ${touched} section${touched === 1 ? '' : 's'}. Adjust anything that is not quite right.`, 'ok');
      } catch (e) { FS.toast(e.message, 'err'); btn.disabled = false; btn.textContent = 'Apply'; }
    };
  };

  async function applyFormat(root, keys, up, analysis) {
    const mode = $('#fm-mode', root).value; const fit = $('#fm-fit', root).value; const margin = Math.max(0, Math.min(40, Number($('#fm-margin', root).value) || 0)) / 100;
    const mirrorRight = $('#fm-mirror', root).checked; const replace = $('#fm-replace', root).checked; const trimOn = $('#fm-trim', root) && $('#fm-trim', root).checked;
    let sources = [];
    let base = up;
    if (trimOn && up.kind !== 'svg') { try { base = (await FS.api('/api/format/trim', { method: 'POST', json: { uploadId: up.id } })).upload; } catch { /* use original */ } }
    if (mode === 'split') {
      const cols = Number($('#fm-cols', root).value) || 1; const rows = Number($('#fm-rows', root).value) || 1;
      if (up.kind === 'svg') throw new Error('SVG artwork cannot be split on the server - use "same artwork" or rasterise it first');
      const r = await FS.api('/api/format/split', { method: 'POST', json: { uploadId: base.id, cols, rows } }); sources = r.uploads;
      if (sources.length < keys.length) FS.toast(`The grid makes ${sources.length} pieces for ${keys.length} sections - extra sections are skipped`);
    }
    let n = 0;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]; const s = ED.data.sections[k]; const b = ED.bbox(k); const u = mode === 'split' ? sources[i] : base; if (!u) continue;
      await ED.editSection(k, async (tmp) => {
        const img = await loadImg(u.url); const iw = img.width; const ih = img.height; const w = b.w * (1 - 2 * margin); const h = b.h * (1 - 2 * margin);
        const sc = fit === 'cover' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
        img.set({ left: b.x + b.w / 2, top: b.y + b.h / 2, originX: 'center', originY: 'center', scaleX: sc, scaleY: sc, flipX: mirrorRight && s.role === 'right', name: mode === 'split' ? `Artwork part ${i + 1}` : 'Artwork', fsKind: 'image', fsSrc: u.url });
        if (fit === 'cover') img.set('clipPath', new fabric.Rect({ left: b.x, top: b.y, width: b.w, height: b.h, absolutePositioned: true }));
        tmp.add(img);
      }, { replace });
      n++;
    }
    return n;
  }

  /** Logo / marking suggestions as fractions of each section's content area. */
  async function applyLogo(root, keys, up) {
    const get = (id) => $(id, root); const want = (id) => get(id) && get(id).checked; let n = 0;
    const font = 'Oswald'; await ED.ensureFont(font);
    const seen = {};
    for (const k of keys) {
      const s = ED.data.sections[k]; const b = ED.bbox(k); const role = s.role; const first = !seen[role]; seen[role] = true;
      const side = role === 'left' || role === 'right'; const end = role === 'front' || role === 'back'; const top = role === 'top';
      await ED.editSection(k, async (tmp) => {
        const X = (v) => b.x + v * b.w; const Y = (v) => b.y + v * b.h;
        if (side && first && want('#lg-stripe')) tmp.add(new fabric.Rect({ left: b.x, top: Y(0.56), width: b.w, height: b.h * 0.07, fill: get('#lg-stripec').value, name: 'Vehicle stripe' }));
        if (side && first && want('#lg-door')) { const img = await loadImg(up.url); const sc = Math.min(b.w * 0.2 / img.width, b.h * 0.26 / img.height); img.set({ left: X(role === 'left' ? 0.5 : 0.5), top: Y(0.4), originX: 'center', originY: 'center', scaleX: sc, scaleY: sc, name: 'Door logo', fsKind: 'image', fsSrc: up.url }); tmp.add(img); }
        if (side && first && want('#lg-name')) tmp.add(new fabric.IText(get('#lg-nametxt').value || 'POLICE', { left: X(0.5), top: Y(0.7), originX: 'center', originY: 'center', fontFamily: font, fontWeight: '700', fontSize: b.h * 0.11, charSpacing: 120, fill: '#10131a', name: 'Department name' }));
        if (side && first && want('#lg-unit')) tmp.add(new fabric.IText(get('#lg-unittxt').value || '01', { left: X(0.82), top: Y(0.4), originX: 'center', originY: 'center', fontFamily: 'Bebas Neue', fontSize: b.h * 0.14, fill: '#10131a', name: 'Unit number' }));
        if (top && first && want('#lg-roof')) { const img = await loadImg(up.url); const sc = Math.min(b.w * 0.5 / img.width, b.h * 0.5 / img.height); img.set({ left: X(0.5), top: Y(0.5), originX: 'center', originY: 'center', scaleX: sc, scaleY: sc, name: 'Roof marking', fsKind: 'image', fsSrc: up.url }); tmp.add(img); }
        if (top && first && want('#lg-unit')) tmp.add(new fabric.IText(get('#lg-unittxt').value || '01', { left: X(0.5), top: Y(0.82), originX: 'center', originY: 'center', fontFamily: 'Bebas Neue', fontSize: b.h * 0.14, fill: '#10131a', name: 'Roof ID' }));
        if (end && first && want('#lg-end')) { const img = await loadImg(up.url); const sc = Math.min(b.w * 0.18 / img.width, b.h * 0.2 / img.height); img.set({ left: X(0.5), top: Y(0.38), originX: 'center', originY: 'center', scaleX: sc, scaleY: sc, name: role === 'front' ? 'Front logo' : 'Rear logo', fsKind: 'image', fsSrc: up.url }); tmp.add(img); }
        if (role === 'back' && first && want('#lg-rear')) { const c = get('#lg-rearc').value; const cnt = 6; const bh = b.h * 0.34 / cnt; for (let i = 0; i < cnt; i++) tmp.add(new fabric.Polygon([{ x: X(0.1), y: Y(0.55) + i * bh }, { x: X(0.5), y: Y(0.55) + i * bh + bh * 0.55 }, { x: X(0.9), y: Y(0.55) + i * bh }, { x: X(0.9), y: Y(0.55) + i * bh + bh * 0.45 }, { x: X(0.5), y: Y(0.55) + i * bh + bh }, { x: X(0.1), y: Y(0.55) + i * bh + bh * 0.45 }], { fill: i % 2 ? '#ffffff' : c, name: 'Rear chevron' })); }
        if (end && first && want('#lg-name') && role === 'back') tmp.add(new fabric.IText(get('#lg-nametxt').value || 'POLICE', { left: X(0.5), top: Y(0.2), originX: 'center', originY: 'center', fontFamily: font, fontWeight: '700', fontSize: b.h * 0.12, charSpacing: 120, fill: '#10131a', name: 'Department name' }));
      });
      n++;
    }
    return n;
  }
})();
