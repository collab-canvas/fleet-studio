/* FleetStudio editor panels (left tool panels + right properties/layers) */
(function () {
  const esc = FS.esc; const $ = (s, r = document) => r.querySelector(s);
  const ic = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
  const TABS = [
    ['templates', 'Templates', ic('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/>')],
    ['elements', 'Elements', ic('<path d="M4 18 12 5l8 13z"/><path d="M3 21h18"/>')],
    ['text', 'Text', ic('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>')],
    ['images', 'Images', ic('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>')],
    ['stripes', 'Stripes', ic('<path d="M3 8h18M3 12h18M3 16h18" /><path d="M3 5h18" opacity=".4"/>')],
    ['shapes', 'Shapes', ic('<circle cx="8" cy="8" r="4"/><rect x="12" y="12" width="9" height="9" rx="1"/>')],
    ['presets', 'Presets', ic('<path d="M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z"/>')],
    ['colours', 'Colours', ic('<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.5-2s0-2 1.5-2h2a3 3 0 0 0 3-3A9 9 0 0 0 12 3z"/><circle cx="7.5" cy="11" r="1"/><circle cx="11" cy="7" r="1"/><circle cx="16" cy="8" r="1"/>')],
    ['uploads', 'Uploads', ic('<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 20h16"/>')],
  ];
  const state = { tab: 'templates', presetCache: null, uploads: null, presetQ: '', presetCat: '' };
  ED.panelState = state;

  ED.renderRail = () => {
    $('#rail').innerHTML = TABS.map(([k, l, svg]) => `<button class="rail-btn ${state.tab === k ? 'active' : ''}" data-tab="${k}" title="${l}">${svg}<span>${l}</span></button>`).join('');
  };
  ED.setTab = (k) => { state.tab = k; ED.renderRail(); ED.renderPanel(); };
  document.addEventListener('click', (e) => { const b = e.target.closest('.rail-btn'); if (b) ED.setTab(b.dataset.tab); });

  const swatches = (cls = 'sw', attr = 'data-c') => ED.PALETTE.map((c) => `<button class="${cls}" ${attr}="${c}" style="background:${c}" title="${c}"></button>`).join('');

  ED.renderPanel = async () => {
    const p = $('#panel'); const fn = PANELS[state.tab]; if (!fn) return;
    p.innerHTML = ''; const html = await fn(); p.innerHTML = html; (BIND[state.tab] || (() => {}))(p);
  };

  // ------------------------------------------------------------------ PANELS (html)
  const PANELS = {
    async templates() {
      const v = ED.vehicle; const out = ED.meta.templateStatus || [];
      const secs = ED.data.sectionOrder.map((k) => { const s = ED.data.sections[k]; const st = out.find((o) => o.key === k) || {}; return `<div class="list-item ${k === ED.activeKey ? 'sel' : ''}" data-sec="${esc(k)}" style="${k === ED.activeKey ? 'border-color:var(--teal)' : ''}"><div class="sq"><img src="/api/template-versions/${s.versionId}/thumb" alt="" data-fallback="/api/template-versions/${s.versionId}/image"></div><div class="grow"><b>${esc(s.label)}</b><div class="small dim">${s.width}×${s.height} · v${s.version} · ${ED.objectCount(k)} objects</div>${st.outdated ? '<span class="badge warn">template updated</span>' : ''}${st.removed ? ' <span class="badge red">removed at source</span>' : ''}</div></div>`; }).join('');
      return `<h3>${esc(v ? v.name : 'Vehicle')}</h3><p class="small muted">${esc(v ? v.category : '')} · ${ED.data.sectionOrder.length} template section${ED.data.sectionOrder.length === 1 ? '' : 's'}. Pick a section to edit; each keeps its own artwork.</p>${secs}
        <div class="prop-group" style="margin-top:14px"><b>Section tools</b><div class="stack" style="gap:8px"><button class="btn sm" id="t-mirror">Mirror this section onto the opposite side</button><button class="btn sm" id="t-copy">Copy this section's artwork to other sections…</button><button class="btn sm" id="t-vehicle">Move design to a different vehicle…</button></div></div>
        <div class="prop-group"><b>Template guide opacity</b><input type="range" id="t-op" min="0" max="1" step="0.05" value="${ED.guideOpacity}"></div>
        <p class="small dim">Exports contain only your artwork on a transparent background, at each template's exact size and filename.</p>`;
    },
    async elements() {
      return `<h3>Lines &amp; curves</h3><div class="lib-grid" style="grid-template-columns:repeat(3,1fr)">${[['line', 'Straight'], ['angled', 'Angled'], ['curve', 'Curve'], ['s-curve', 'S-curve'], ['dashed', 'Dashed']].map(([k, l]) => `<div class="lib-item" data-line="${k}">${l}</div>`).join('')}</div>
        <h3 style="margin-top:18px">Base colour</h3><p class="small muted">Fill the whole template area with a colour (sent to the back).</p><div class="swatches">${swatches('sw', 'data-base')}</div>
        <h3 style="margin-top:18px">Custom SVG graphic</h3><p class="small muted">Paste SVG code. It is cleaned for safety (scripts and external links are removed) and stays editable.</p><textarea id="svg-code" rows="5" placeholder="&lt;svg viewBox='0 0 100 100'&gt;…&lt;/svg&gt;"></textarea><button class="btn sm primary" id="svg-add" style="margin-top:8px">Add SVG</button>`;
    },
    async text() {
      return `<h3>Add text</h3><div class="stack" style="gap:8px"><button class="btn" data-text='{"text":"POLICE","font":"Oswald","weight":"700","spacing":80}' style="font-family:Oswald;font-size:1.2rem">POLICE</button><button class="btn" data-text='{"text":"SHERIFF","font":"Anton"}' style="font-family:Anton;font-size:1.2rem">SHERIFF</button><button class="btn" data-text='{"text":"Department Name","font":"Montserrat","weight":"800"}' style="font-family:Montserrat">Department Name</button><button class="btn" data-text='{"text":"01","font":"Bebas Neue","size":220}' style="font-family:'Bebas Neue';font-size:1.3rem">Unit number 01</button><button class="btn" data-text='{"text":"Call 911","font":"Roboto Condensed","weight":"400"}' style="font-family:'Roboto Condensed'">Small text</button></div>
        <h3 style="margin-top:18px">Custom fonts</h3><p class="small muted">Upload a TTF, OTF, WOFF or WOFF2 font you have the right to use.</p><div class="row"><input type="text" id="font-name" placeholder="Font name" maxlength="40"><button class="btn sm" id="font-up">Upload</button></div><input type="file" id="font-file" accept=".ttf,.otf,.woff,.woff2" class="hidden">${ED.customFonts.length ? `<div class="small muted" style="margin-top:8px">Your fonts: ${ED.customFonts.map((f) => esc(f.family)).join(', ')}</div>` : ''}`;
    },
    async images() {
      if (!state.uploads) { try { state.uploads = (await FS.api('/api/uploads')).uploads; } catch { state.uploads = []; } }
      return `<h3>Images &amp; logos</h3><div class="dropzone" id="img-drop">Drop PNG, JPG or SVG here<br><span class="small">or click to browse (max 10 MB)</span></div><input type="file" id="img-file" accept="image/png,image/jpeg,image/svg+xml" multiple class="hidden">
        <h3 style="margin-top:18px">Your uploads</h3>${state.uploads.length ? `<div class="lib-grid">${state.uploads.map((u) => `<div class="lib-item" data-up="${u.id}" data-kind="${u.kind}" title="${esc(u.name || '')}"><img src="${u.url}" alt="${esc(u.name || '')}"><button class="x" data-del="${u.id}" title="Delete" aria-label="Delete">${FS.icon('x', 12)}</button></div>`).join('')}</div>` : '<div class="empty small">Nothing uploaded yet.</div>'}
        <p class="small dim" style="margin-top:10px">Click an upload to place it. Use <b>Uploads</b> in the sidebar to auto-fit a logo or finished livery to your template sections.</p>`;
    },
    async stripes() {
      return `<h3>Stripe generator</h3><div class="stack" style="gap:10px"><div><label class="f">Type</label><select id="s-kind"><option value="band">Single stripe</option><option value="double">Double stripe</option><option value="checker">Checker / checker band</option><option value="chevron">Chevron set</option><option value="diagonal">Diagonal slashes</option><option value="dashed">Dashed stripe</option><option value="wave">Wave</option></select></div>
        <div class="row"><div class="grow"><label class="f">Colour 1</label><input type="color" id="s-c1" value="#14307a"></div><div class="grow"><label class="f">Colour 2</label><input type="color" id="s-c2" value="#ffd400"></div></div>
        <div><label class="f">Thickness <span id="s-th-v">12</span>%</label><input type="range" id="s-th" min="2" max="45" value="12"></div>
        <div><label class="f">Vertical position <span id="s-pos-v">55</span>%</label><input type="range" id="s-pos" min="0" max="95" value="55"></div>
        <div class="row"><div class="grow"><label class="f">Columns / count</label><input type="number" id="s-n" value="14" min="2" max="60"></div><div class="grow"><label class="f">Rows (checker)</label><input type="number" id="s-r" value="2" min="1" max="6"></div></div>
        <button class="btn primary" id="s-add">Add to ${esc(ED.section().label)}</button><button class="btn sm" id="s-all">Add to every side section (left/right)</button></div><p class="small dim" style="margin-top:10px">Stripes are added as an editable group. Select it and choose Ungroup to edit pieces individually.</p>`;
    },
    async shapes() {
      const kinds = [['rect', 'Rectangle'], ['rounded', 'Rounded'], ['circle', 'Circle'], ['ellipse', 'Ellipse'], ['triangle', 'Triangle'], ['ring', 'Ring'], ['diamond', 'Diamond'], ['hexagon', 'Hexagon'], ['star', 'Star'], ['shield', 'Shield'], ['crest', 'Crest'], ['arrow', 'Arrow'], ['plus', 'Plus'], ['chevron', 'Chevron']];
      return `<h3>Shapes</h3><div class="lib-grid">${kinds.map(([k, l]) => `<div class="lib-item" data-shape="${k}">${l}</div>`).join('')}</div><p class="small dim" style="margin-top:12px">Shapes use your last chosen colour. Change fill, stroke, gradient and opacity in Properties.</p>`;
    },
    async presets() {
      if (!state.presetCache) { try { state.presetCache = await FS.api('/api/presets'); } catch { state.presetCache = { presets: [], categories: [] }; } }
      const pc = state.presetCache; const q = state.presetQ.toLowerCase();
      const list = pc.presets.filter((p) => (!state.presetCat || p.category === state.presetCat) && (!q || (p.name + p.description).toLowerCase().includes(q)));
      return `<h3>Describe a livery</h3><textarea id="as-text" rows="3" placeholder="e.g. Police livery with a white base, dark blue and yellow checker stripes, POLICE text and a badge"></textarea><button class="btn sm primary" id="as-go" style="margin-top:8px">Generate starting layout</button><div id="as-out" class="small muted" style="margin-top:8px"></div>
        <h3 style="margin-top:18px">Presets</h3><input type="search" id="pr-q" placeholder="Search presets" value="${esc(state.presetQ)}"><div class="chips" style="margin:10px 0">${['', ...pc.categories].map((c) => `<span class="chip ${state.presetCat === c ? 'active' : ''}" data-pc="${esc(c)}">${c || 'All'}</span>`).join('')}</div>
        ${list.map((p) => `<div class="list-item" data-preset="${p.id}"><div class="sq" data-pv="${p.id}" style="width:64px;height:40px"></div><div class="grow"><b class="small">${esc(p.name)}</b><div class="small dim">${esc(p.category)}${p.isSystem ? '' : ' · by ' + esc(p.author || '?')}</div></div><button class="btn icon ghost" data-fav="${p.id}" title="Favourite">${FS.icon('star', 16, !!p.favourited)}</button></div>`).join('') || '<div class="empty small">No presets match.</div>'}
        <div class="prop-group" style="margin-top:14px"><b>Share</b><button class="btn sm" id="pr-save">Save current design as my preset…</button></div>`;
    },
    async colours() {
      const doc = ED.collectColors();
      return `<h3>Colour palette</h3><div class="swatches">${swatches()}</div>
        <div class="row" style="margin-top:12px"><input type="color" id="c-custom" value="${ED.lastColor || '#2dd4bf'}"><input type="text" id="c-hex" placeholder="#hex" style="width:110px" value="${ED.lastColor || ''}"><button class="btn sm" id="c-apply">Apply to selection</button></div>
        ${ED.recent.length ? `<h3 style="margin-top:16px">Recent</h3><div class="swatches">${ED.recent.map((c) => `<button class="sw" data-c="${c}" style="background:${c}"></button>`).join('')}</div>` : ''}
        <h3 style="margin-top:16px">Colours in this section</h3>${doc.length ? `<div class="swatches">${doc.map((c) => `<button class="sw" data-doc="${c}" style="background:${c}" title="Click to replace ${c} everywhere"></button>`).join('')}</div><p class="small dim" style="margin-top:6px">Click a colour to replace it in every section of this project.</p>` : '<div class="small dim">Nothing coloured yet.</div>'}`;
    },
    async uploads() {
      return `<h3>Convert artwork</h3><p class="small muted">Upload a finished livery or a logo and FleetStudio fits it to this vehicle's template sections using each section's detected content area. You can always adjust the result by hand.</p><div class="stack" style="gap:8px"><button class="btn primary" id="u-format">Auto-format artwork to sections…</button><button class="btn" id="u-logo">Place a logo automatically…</button></div>
        <div class="alert info small" style="margin-top:14px">Automatic conversion is best-effort. Arbitrary artwork cannot always be mapped perfectly onto a vehicle's UV layout, so every result is a normal editable layer. Use the placement tools to correct it.</div>`;
    },
  };

  // ------------------------------------------------------------------ BIND (events)
  const BIND = {
    templates(p) {
      p.querySelectorAll('[data-sec]').forEach((el) => el.addEventListener('click', () => ED.switchSection(el.dataset.sec)));
      $('#t-op', p).oninput = (e) => ED.setGuideOpacity(Number(e.target.value));
      $('#t-mirror', p).onclick = () => ED.mirrorActive();
      $('#t-copy', p).onclick = () => ED.copyDialog();
      $('#t-vehicle', p).onclick = () => ED.changeVehicleDialog();
    },
    elements(p) {
      p.querySelectorAll('[data-line]').forEach((el) => el.onclick = () => ED.addLine(el.dataset.line));
      p.querySelectorAll('[data-base]').forEach((el) => el.onclick = () => ED.baseFill(el.dataset.base));
      $('#svg-add', p).onclick = async () => {
        const code = $('#svg-code', p).value.trim(); if (!code) return;
        try { const d = await FS.api('/api/uploads?name=Pasted%20SVG', { method: 'POST', body: code, headers: { 'Content-Type': 'application/octet-stream' } }); await ED.addSvgFromUrl(d.upload.url, { name: 'Custom SVG' }); state.uploads = null; $('#svg-code', p).value = ''; } catch (e) { FS.toast(e.message, 'err'); }
      };
    },
    text(p) {
      p.querySelectorAll('[data-text]').forEach((el) => el.onclick = () => ED.addText(JSON.parse(el.dataset.text)));
      $('#font-up', p).onclick = () => { if (!$('#font-name', p).value.trim()) return FS.toast('Name the font first', 'err'); $('#font-file', p).click(); };
      $('#font-file', p).onchange = async (e) => {
        const f = e.target.files[0]; if (!f) return;
        try { await FS.api(`/api/fonts?family=${encodeURIComponent($('#font-name', p).value.trim())}`, { method: 'POST', body: await f.arrayBuffer(), headers: { 'Content-Type': 'application/octet-stream' } }); await ED.loadCustomFonts(); FS.toast('Font added', 'ok'); ED.renderPanel(); ED.renderProps(); } catch (er) { FS.toast(er.message, 'err'); }
      };
    },
    images(p) {
      const drop = $('#img-drop', p); const file = $('#img-file', p);
      drop.onclick = () => file.click();
      ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
      ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
      drop.addEventListener('drop', (e) => ED.uploadFiles(e.dataTransfer.files));
      file.onchange = () => ED.uploadFiles(file.files);
      p.querySelectorAll('[data-up]').forEach((el) => el.addEventListener('click', async (e) => {
        if (e.target.closest('[data-del]')) return;
        try { el.dataset.kind === 'svg' ? await ED.addSvgFromUrl(`/api/uploads/${el.dataset.up}`) : await ED.addImageFromUrl(`/api/uploads/${el.dataset.up}`, { name: 'Image' }); } catch (er) { FS.toast(er.message, 'err'); }
      }));
      p.querySelectorAll('[data-del]').forEach((el) => el.onclick = async () => { if (await FS.confirm('Delete this upload?', 'Delete', true)) { await FS.api(`/api/uploads/${el.dataset.del}`, { method: 'DELETE' }); state.uploads = null; ED.renderPanel(); } });
    },
    stripes(p) {
      const read = () => ({ c1: $('#s-c1', p).value, c2: $('#s-c2', p).value, thick: Number($('#s-th', p).value), pos: Number($('#s-pos', p).value), cols: Number($('#s-n', p).value), count: Number($('#s-n', p).value), rows: Number($('#s-r', p).value) });
      $('#s-th', p).oninput = (e) => $('#s-th-v', p).textContent = e.target.value; $('#s-pos', p).oninput = (e) => $('#s-pos-v', p).textContent = e.target.value;
      $('#s-add', p).onclick = () => ED.addStripes($('#s-kind', p).value, read());
      $('#s-all', p).onclick = async () => { ED.storeActive(); const kind = $('#s-kind', p).value; const o = read(); const cur = ED.activeKey; let n = 0; for (const k of ED.data.sectionOrder) { if (!['left', 'right'].includes(ED.data.sections[k].role)) continue; await ED.loadSection(k); ED.addStripes(kind, o); ED.canvas.discardActiveObject(); n++; } await ED.loadSection(cur); FS.toast(`Added to ${n} sections`, 'ok'); ED.renderPanel(); };
    },
    shapes(p) { p.querySelectorAll('[data-shape]').forEach((el) => el.onclick = () => ED.addShape(el.dataset.shape)); },
    presets(p) {
      const q = $('#pr-q', p); q.oninput = () => { state.presetQ = q.value; clearTimeout(q._t); q._t = setTimeout(() => { ED.renderPanel().then(() => { const n = $('#pr-q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 250); };
      p.querySelectorAll('[data-pc]').forEach((el) => el.onclick = () => { state.presetCat = el.dataset.pc; ED.renderPanel(); });
      p.querySelectorAll('[data-preset]').forEach((el) => el.addEventListener('click', (e) => { if (e.target.closest('[data-fav]')) return; ED.applyPresetById(el.dataset.preset); }));
      p.querySelectorAll('[data-fav]').forEach((el) => el.onclick = async () => { try { const r = await FS.api('/api/favourites', { method: 'POST', json: { type: 'preset', id: el.dataset.fav } }); el.innerHTML = FS.icon('star', 16, !!r.favourited); } catch (e) { FS.toast(e.message, 'err'); } });
      $('#as-go', p).onclick = async () => {
        const t = $('#as-text', p).value; if (t.trim().length < 4) return FS.toast('Describe the livery first', 'err');
        try { const r = await FS.api('/api/assist', { method: 'POST', json: { prompt: t } }); $('#as-out', p).innerHTML = `<b>What I understood</b><ul style="margin:4px 0 0 18px;padding:0">${r.understood.map((u) => `<li>${esc(u)}</li>`).join('')}</ul><div style="margin-top:6px">Applied as an editable layout - adjust anything.</div>`; await ED.applyPresetData(r.data, { confirmReplace: true }); } catch (e) { FS.toast(e.message, 'err'); }
      };
      $('#pr-save', p).onclick = () => ED.savePresetDialog();
      // lazy small previews
      p.querySelectorAll('[data-pv]').forEach(async (el) => { try { const d = await FS.api(`/api/presets/${el.dataset.pv}`); const img = await ED.renderPresetPreview(d.preset.data); el.appendChild(img); } catch { /* preview optional */ } });
    },
    colours(p) {
      p.querySelectorAll('[data-c]').forEach((el) => el.onclick = () => { ED.setFill(el.dataset.c); ED.renderProps(); });
      $('#c-custom', p).oninput = (e) => { $('#c-hex', p).value = e.target.value; };
      $('#c-apply', p).onclick = () => { const v = $('#c-hex', p).value.trim() || $('#c-custom', p).value; if (!/^#[0-9a-f]{3,8}$/i.test(v)) return FS.toast('Enter a hex colour like #14307a', 'err'); ED.setFill(v); ED.renderProps(); };
      p.querySelectorAll('[data-doc]').forEach((el) => el.onclick = () => {
        const from = el.dataset.doc; const m = FS.modal(`<h2>Replace ${esc(from)}</h2><p class="muted">Change every object using this colour, in all sections.</p><input type="color" id="rc" value="${from}"><div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">Replace everywhere</button></div>`);
        m.el.addEventListener('click', async (e) => { const b = e.target.closest('[data-x]'); if (!b) return; const to = $('#rc', m.el).value; m.close(); if (b.dataset.x === 'yes') { const n = await ED.replaceColorEverywhere(from, to); FS.toast(`Replaced ${n} use${n === 1 ? '' : 's'}`, 'ok'); ED.renderPanel(); } });
      });
    },
    uploads(p) { $('#u-format', p).onclick = () => ED.formatDialog('format'); $('#u-logo', p).onclick = () => ED.formatDialog('logo'); },
  };

  /** Lets other editor modules add a rail tab + left panel. html() returns markup, bind(panelEl) wires it. */
  ED.registerPanel = ({ key, label, svg, html, bind, after }) => {
    const i = TABS.findIndex((x) => x[0] === after);
    TABS.splice(i < 0 ? TABS.length : i + 1, 0, [key, label, ic(svg)]);
    PANELS[key] = html; BIND[key] = bind || (() => {});
    if ($('#rail')) ED.renderRail();
  };

  ED.baseFill = (color) => {
    const b = ED.bbox(); const r = new fabric.Rect({ left: b.x, top: b.y, width: b.w, height: b.h, fill: color, name: 'Base colour', strokeUniform: true });
    ED.canvas.add(r); ED.canvas.sendToBack(r); ED.canvas.setActiveObject(r); ED.rememberColor(color); ED.canvas.requestRenderAll(); ED.commit(); ED.emit('objects');
  };

  ED.uploadFiles = async (files) => {
    for (const f of files) {
      try {
        const d = await FS.api(`/api/uploads?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: await f.arrayBuffer(), headers: { 'Content-Type': 'application/octet-stream' } });
        state.uploads = null; d.upload.kind === 'svg' ? await ED.addSvgFromUrl(d.upload.url, { name: f.name.slice(0, 30) }) : await ED.addImageFromUrl(d.upload.url, { name: f.name.replace(/\.\w+$/, '').slice(0, 30) });
        FS.toast(`Added ${f.name}`, 'ok');
      } catch (e) { FS.toast(`${f.name}: ${e.message}`, 'err'); }
    }
    if (ED.panelState.tab === 'images') ED.renderPanel();
  };

  ED.switchSection = async (key) => { if (key === ED.activeKey) return; await ED.loadSection(key); renderTabs(); ED.renderPanel(); };
  function renderTabs() {
    $('#section-tabs').innerHTML = ED.data.sectionOrder.map((k) => `<button class="${k === ED.activeKey ? 'active' : ''}" data-st="${esc(k)}">${esc(ED.data.sections[k].label)}${ED.objectCount(k) ? '<span class="dot"></span>' : ''}</button>`).join('');
  }
  ED.renderTabs = renderTabs;
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-st]'); if (b) ED.switchSection(b.dataset.st); });

  // ------------------------------------------------------------------ RIGHT: properties / layers
  let rightTab = 'props';
  ED.rightTab = () => rightTab;
  document.addEventListener('click', (e) => { const b = e.target.closest('#right-tabs [data-r]'); if (!b) return; rightTab = b.dataset.r; document.querySelectorAll('#right-tabs button').forEach((x) => x.classList.toggle('active', x === b)); ED.renderRight(); });
  ED.renderRight = () => { if (rightTab === 'props') ED.renderProps(); else if (rightTab === 'layers') ED.renderLayers(); else ED.renderPreviewTab && ED.renderPreviewTab(); };

  const num = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : 0);
  ED.renderProps = () => {
    if (rightTab !== 'props') return;
    const body = $('#right-body'); const a = ED.active();
    if (!a) {
      body.innerHTML = `<div class="prop-group"><b>Section</b><div class="small muted">${esc(ED.section().label)} · ${ED.section().width}×${ED.section().height}px</div></div><div class="empty small">Select an object to edit its position, size, colours and opacity.</div><div class="prop-group" style="margin-top:14px"><b>Shortcuts</b><div class="small dim">Del delete · Ctrl+C/V copy/paste · Ctrl+D duplicate · Ctrl+G group · Arrows nudge (Shift ×10) · Alt = no snapping</div></div>`;
      return;
    }
    const multi = a.type === 'activeSelection'; const isText = /text/i.test(a.type); const b = a.getBoundingRect(true, true);
    const fill = typeof a.fill === 'string' ? a.fill : null; const stroke = typeof a.stroke === 'string' ? a.stroke : null;
    const hex = (c) => { try { return c && c !== 'transparent' ? '#' + new fabric.Color(c).toHex().toLowerCase() : '#000000'; } catch { return '#000000'; } };
    body.innerHTML = `
      <div class="prop-group"><b>${multi ? `${a.size()} objects` : esc(a.name || a.type)}</b>${multi ? '' : `<input type="text" id="p-name" value="${esc(a.name || '')}" maxlength="40" placeholder="Layer name">`}</div>
      <div class="prop-group"><b>Position &amp; size</b><div class="fields">
        <div><label>X</label><input type="number" id="p-x" value="${num(b.left)}"></div><div><label>Y</label><input type="number" id="p-y" value="${num(b.top)}"></div>
        <div><label>Width</label><input type="number" id="p-w" value="${num(b.width)}"></div><div><label>Height</label><input type="number" id="p-h" value="${num(b.height)}"></div>
        <div><label>Rotation °</label><input type="number" id="p-r" value="${num(a.angle || 0)}"></div><div><label>Opacity %</label><input type="number" id="p-o" min="0" max="100" value="${Math.round((a.opacity ?? 1) * 100)}"></div></div>
        <label class="f" style="margin-top:8px"><input type="checkbox" id="p-ratio" checked> Keep aspect ratio</label></div>
      <div class="prop-group"><b>Align to section</b><div class="row wrap-r gap-s">${[['left', 'alignLeft'], ['center', 'alignCenter'], ['right', 'alignRight'], ['top', 'alignTop'], ['middle', 'alignMiddle'], ['bottom', 'alignBottom']].map(([k, s]) => `<button class="btn sm icon" data-al="${k}" title="Align ${k}" aria-label="Align ${k}">${FS.icon(s, 16)}</button>`).join('')}</div></div>
      ${a.type === 'group' || multi ? '' : ''}
      <div class="prop-group"><b>Colour</b><div class="row"><div><label class="f">Fill</label><input type="color" id="p-fill" value="${hex(fill)}" ${fill ? '' : 'disabled'}></div><div><label class="f">Stroke</label><input type="color" id="p-stroke" value="${hex(stroke)}"></div><div class="grow"><label class="f">Stroke width</label><input type="number" id="p-sw" min="0" step="1" value="${num(a.strokeWidth || 0)}"></div></div>
        <div class="row" style="margin-top:8px"><button class="btn sm" id="p-grad">Gradient…</button><button class="btn sm ghost" id="p-nofill">No fill</button></div><div class="swatches" style="margin-top:8px">${ED.PALETTE.slice(0, 14).map((c) => `<button class="sw" data-c="${c}" style="background:${c}"></button>`).join('')}</div></div>
      ${isText ? `<div class="prop-group"><b>Text</b><select id="p-font">${ED.allFonts().map((f) => `<option ${a.fontFamily === f ? 'selected' : ''} style="font-family:'${esc(f)}'">${esc(f)}</option>`).join('')}</select>
        <div class="fields" style="margin-top:8px"><div><label>Size</label><input type="number" id="p-fs" value="${num(a.fontSize)}"></div><div><label>Letter spacing</label><input type="number" id="p-ls" value="${a.charSpacing || 0}"></div></div>
        <div class="row gap-s" style="margin-top:8px"><button class="btn sm icon ${a.fontWeight === '700' || a.fontWeight === 'bold' ? 'active' : ''}" id="p-b"><b>B</b></button><button class="btn sm icon ${a.fontStyle === 'italic' ? 'active' : ''}" id="p-i"><i>I</i></button>${['left', 'center', 'right'].map((x) => `<button class="btn sm icon ${a.textAlign === x ? 'active' : ''}" data-ta="${x}">${FS.icon({ left: 'textLeft', center: 'textCenter', right: 'textRight' }[x], 16)}</button>`).join('')}</div>${multi ? '' : '<div class="small dim" style="margin-top:6px">Double-click the text on the canvas to edit it.</div>'}</div>` : ''}
      <div class="prop-group"><b>Arrange</b><div class="row wrap-r gap-s"><button class="btn sm" data-o="front">Front</button><button class="btn sm" data-o="up">Forward</button><button class="btn sm" data-o="down">Back</button><button class="btn sm" data-o="back">To back</button></div>
        <div class="row wrap-r gap-s" style="margin-top:6px"><button class="btn sm" id="p-fh">${FS.icon('flipH', 15)} Flip horizontal</button><button class="btn sm" id="p-fv">${FS.icon('flipV', 15)} Flip vertical</button><button class="btn sm" id="p-dup">Duplicate</button>${multi ? '<button class="btn sm" id="p-grp">Group</button>' : ''}${a.type === 'group' ? '<button class="btn sm" id="p-ugrp">Ungroup</button>' : ''}<button class="btn sm" id="p-lock">${a.locked ? 'Unlock' : 'Lock'}</button><button class="btn sm danger" id="p-del">Delete</button></div></div>`;
    bindProps(body, a);
  };

  function bindProps(body, a) {
    const g = (id) => $(id, body); const c = ED.canvas;
    const done = () => { a.setCoords(); c.requestRenderAll(); ED.commitSoon(); };
    const ratio = () => g('#p-ratio') && g('#p-ratio').checked;
    if (g('#p-name')) g('#p-name').onchange = (e) => { a.set('name', e.target.value); ED.commit(); ED.emit('objects'); };
    g('#p-x').onchange = (e) => { const b = a.getBoundingRect(true, true); a.set('left', a.left + (Number(e.target.value) - b.left)); done(); };
    g('#p-y').onchange = (e) => { const b = a.getBoundingRect(true, true); a.set('top', a.top + (Number(e.target.value) - b.top)); done(); };
    g('#p-w').onchange = (e) => { const b = a.getBoundingRect(true, true); const w = Math.max(1, Number(e.target.value)); const f = w / b.width; a.set('scaleX', a.scaleX * f); if (ratio()) a.set('scaleY', a.scaleY * f); done(); ED.renderProps(); };
    g('#p-h').onchange = (e) => { const b = a.getBoundingRect(true, true); const h = Math.max(1, Number(e.target.value)); const f = h / b.height; a.set('scaleY', a.scaleY * f); if (ratio()) a.set('scaleX', a.scaleX * f); done(); ED.renderProps(); };
    g('#p-r').onchange = (e) => { a.rotate(Number(e.target.value) || 0); done(); };
    g('#p-o').oninput = (e) => { a.set('opacity', Math.max(0, Math.min(1, Number(e.target.value) / 100))); c.requestRenderAll(); ED.commitSoon(); };
    body.querySelectorAll('[data-al]').forEach((b) => b.onclick = () => { ED.align(b.dataset.al); ED.renderProps(); });
    body.querySelectorAll('[data-c]').forEach((b) => b.onclick = () => { ED.setFill(b.dataset.c); ED.renderProps(); });
    if (!g('#p-fill').disabled) g('#p-fill').oninput = (e) => ED.setFill(e.target.value, { commit: false }); g('#p-fill').onchange = () => ED.commit();
    g('#p-stroke').oninput = (e) => { ED.activeList().forEach((o) => { o.set('stroke', e.target.value); if (!(o.strokeWidth > 0)) o.set('strokeWidth', 4); o.dirty = true; }); c.requestRenderAll(); }; g('#p-stroke').onchange = () => { ED.commit(); ED.renderProps(); };
    g('#p-sw').onchange = (e) => { ED.activeList().forEach((o) => { o.set('strokeWidth', Math.max(0, Number(e.target.value) || 0)); o.dirty = true; }); done(); };
    g('#p-nofill').onclick = () => { ED.activeList().forEach((o) => o.set('fill', 'rgba(0,0,0,0)')); c.requestRenderAll(); ED.commit(); ED.renderProps(); };
    g('#p-grad').onclick = () => gradientDialog(a);
    if (g('#p-font')) g('#p-font').onchange = async (e) => { await ED.ensureFont(e.target.value); ED.activeList().forEach((o) => o.set('fontFamily', e.target.value)); c.requestRenderAll(); ED.commit(); };
    if (g('#p-fs')) g('#p-fs').onchange = (e) => { ED.activeList().forEach((o) => o.set('fontSize', Math.max(4, Number(e.target.value) || 40))); done(); };
    if (g('#p-ls')) g('#p-ls').onchange = (e) => { ED.activeList().forEach((o) => o.set('charSpacing', Number(e.target.value) || 0)); done(); };
    if (g('#p-b')) g('#p-b').onclick = () => { ED.activeList().forEach((o) => o.set('fontWeight', o.fontWeight === '700' || o.fontWeight === 'bold' ? '400' : '700')); done(); ED.renderProps(); };
    if (g('#p-i')) g('#p-i').onclick = () => { ED.activeList().forEach((o) => o.set('fontStyle', o.fontStyle === 'italic' ? 'normal' : 'italic')); done(); ED.renderProps(); };
    body.querySelectorAll('[data-ta]').forEach((b) => b.onclick = () => { ED.activeList().forEach((o) => o.set('textAlign', b.dataset.ta)); done(); ED.renderProps(); });
    body.querySelectorAll('[data-o]').forEach((b) => b.onclick = () => ED.order(b.dataset.o));
    g('#p-fh').onclick = () => { ED.activeList().forEach((o) => o.set('flipX', !o.flipX)); done(); };
    g('#p-fv').onclick = () => { ED.activeList().forEach((o) => o.set('flipY', !o.flipY)); done(); };
    g('#p-dup').onclick = () => ED.duplicate();
    if (g('#p-grp')) g('#p-grp').onclick = () => ED.group();
    if (g('#p-ugrp')) g('#p-ugrp').onclick = () => ED.ungroup();
    g('#p-lock').onclick = () => ED.setLocked(a, !a.locked);
    g('#p-del').onclick = () => ED.remove();
  }

  function gradientDialog(a) {
    const cur = a.fill && a.fill.colorStops ? a.fill : null;
    const c1 = cur ? cur.colorStops[0].color : '#14307a'; const c2 = cur ? cur.colorStops[cur.colorStops.length - 1].color : '#2dd4bf';
    const m = FS.modal(`<h2>Gradient fill</h2><div class="row"><div><label class="f">From</label><input type="color" id="g1" value="${new fabric.Color(c1).toHex() ? '#' + new fabric.Color(c1).toHex() : '#14307a'}"></div><div><label class="f">To</label><input type="color" id="g2" value="#${new fabric.Color(c2).toHex()}"></div><div class="grow"><label class="f">Direction</label><select id="gd"><option value="h">Left to right</option><option value="v">Top to bottom</option><option value="d">Diagonal</option></select></div></div><div class="row" style="justify-content:flex-end;margin-top:18px"><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">Apply</button></div>`);
    m.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-x]'); if (!b) return; const v = { a: $('#g1', m.el).value, b: $('#g2', m.el).value, d: $('#gd', m.el).value }; m.close(); if (b.dataset.x !== 'yes') return;
      ED.activeList().forEach((o) => { const w = o.width; const h = o.height; const co = v.d === 'h' ? { x1: -w / 2, y1: 0, x2: w / 2, y2: 0 } : v.d === 'v' ? { x1: 0, y1: -h / 2, x2: 0, y2: h / 2 } : { x1: -w / 2, y1: -h / 2, x2: w / 2, y2: h / 2 }; o.set('fill', new fabric.Gradient({ type: 'linear', gradientUnits: 'pixels', coords: co, colorStops: [{ offset: 0, color: v.a }, { offset: 1, color: v.b }] })); o.dirty = true; });
      ED.canvas.requestRenderAll(); ED.commit(); ED.renderProps();
    });
  }

  // ------------------------------------------------------------------ layers
  ED.renderLayers = () => {
    if (rightTab !== 'layers') return;
    const body = $('#right-body'); const objs = ED.canvas.getObjects().slice().reverse(); const act = ED.activeList();
    body.innerHTML = objs.length ? objs.map((o, i) => `<div class="layer ${act.includes(o) ? 'sel' : ''}" draggable="true" data-i="${objs.length - 1 - i}"><span class="pv" style="background:${typeof o.fill === 'string' && o.fill ? o.fill : '#445'}"></span><span class="nm">${esc(o.name || o.type)}</span><button data-vis title="${o.visible === false ? 'Show' : 'Hide'}">${FS.icon(o.visible === false ? 'eyeOff' : 'eye', 15)}</button><button data-lk title="${o.locked ? 'Unlock' : 'Lock'}">${FS.icon(o.locked ? 'lock' : 'unlock', 15)}</button></div>`).join('') : '<div class="empty small">No layers yet. Add shapes, text, stripes or images.</div>';
    const all = ED.canvas.getObjects();
    body.querySelectorAll('.layer').forEach((el) => {
      const o = all[Number(el.dataset.i)];
      el.onclick = (e) => { if (e.target.closest('button')) return; if (o.selectable !== false) { ED.canvas.setActiveObject(o); ED.canvas.requestRenderAll(); } };
      el.querySelector('[data-vis]').onclick = () => ED.setVisible(o, o.visible === false);
      el.querySelector('[data-lk]').onclick = () => ED.setLocked(o, !o.locked);
      el.ondragstart = (e) => e.dataTransfer.setData('text/plain', el.dataset.i);
      el.ondragover = (e) => { e.preventDefault(); el.classList.add('drag-over'); }; el.ondragleave = () => el.classList.remove('drag-over');
      el.ondrop = (e) => { e.preventDefault(); const from = all[Number(e.dataTransfer.getData('text/plain'))]; if (from && from !== o) { ED.canvas.moveTo(from, all.indexOf(o)); ED.canvas.requestRenderAll(); ED.commit(); ED.emit('objects'); } };
    });
  };

  ED.on('selection', () => { ED.renderProps(); ED.renderLayers(); });
  ED.on('objects', () => { if (rightTab === 'layers') ED.renderLayers(); if (ED.renderTabs) renderTabs(); });
})();
