/* FleetStudio editor tools: Tools panel (colour, grid, arrange, repeat, selection) and an Effects group in Properties. */
(function () {
  const esc = FS.esc; const $ = (s, r = document) => r.querySelector(s);
  const I = (n, s = 17) => FS.icon(n, s);

  FS.registerIcons({
    grid: '<path d="M3 3h18v18H3z"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
    eyedropper: '<path d="m14 7 3 3"/><path d="M4 20l1-4L15 6a2.1 2.1 0 0 1 3 3L8 19Z"/><path d="m15 5 4 4"/>',
    rotateCw: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
    rotateCcw: '<path d="M4 11a8 8 0 1 1 2.3 5.7"/><path d="M4 4v7h7"/>',
    distH: '<path d="M4 4v16M20 4v16"/><rect x="9.5" y="7" width="5" height="10" rx="1"/>',
    distV: '<path d="M4 4h16M4 20h16"/><rect x="7" y="9.5" width="10" height="5" rx="1"/>',
    repeat: '<rect x="3" y="8" width="7" height="8" rx="1"/><rect x="14" y="8" width="7" height="8" rx="1" stroke-dasharray="2 2"/><path d="M11 12h2"/>',
    replace: '<circle cx="8" cy="8" r="4"/><circle cx="16" cy="16" r="4"/><path d="M13 5h6v6M11 19H5v-6"/>',
    mirror: '<path d="M12 3v18" stroke-dasharray="2 3"/><path d="M9 7 3 12l6 5Z"/><path d="m15 7 6 5-6 5Z" fill="currentColor" fill-opacity=".25"/>',
    target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    swap: '<path d="M7 4 3 8l4 4"/><path d="M3 8h14"/><path d="m17 20 4-4-4-4"/><path d="M21 16H7"/>',
    selectAll: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 3"/><path d="m9 12 2.2 2.2L15.5 10"/>',
    deselect: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="3 3"/>',
    lockAll: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/><path d="M12 15v2"/>',
    eyeAll: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  });

  ED.grid = { on: false, size: 50, snap: false };
  const norm = (c) => { try { return new fabric.Color(c).toHex().toLowerCase(); } catch { return null; } };
  const toRgba = (hex, a) => { try { const [r, g, b] = new fabric.Color(hex).getSource(); return `rgba(${r},${g},${b},${a})`; } catch { return `rgba(0,0,0,${a})`; } };
  const hex6 = (c) => { try { return c ? '#' + new fabric.Color(c).toHex().toLowerCase() : '#000000'; } catch { return '#000000'; } };
  const guard = () => { if (ED.readOnly) { FS.toast('This design is read-only', 'err'); return true; } return false; };
  const done = () => { ED.canvas.requestRenderAll(); ED.commit(); ED.emit('objects'); ED.emit('selection'); };
  const clone = (o) => new Promise((res) => o.clone(res, ED.PROPS));

  /** Run fn on the selected objects in absolute coordinates, then restore the selection. */
  function withSel(min, fn) {
    if (guard()) return;
    const list = ED.activeList().filter((o) => !o.locked);
    if (list.length < min) return FS.toast(min > 1 ? `Select at least ${min} objects first` : 'Select an object first');
    ED.canvas.discardActiveObject();
    const out = fn(list); const objs = out || list;
    const c = ED.canvas;
    if (objs.length > 1) c.setActiveObject(new fabric.ActiveSelection(objs, { canvas: c })); else if (objs.length === 1) c.setActiveObject(objs[0]);
    objs.forEach((o) => o.setCoords()); done();
  }

  // ---------------------------------------------------------------- canvas hooks: grid overlay + grid snapping
  function hook() {
    const c = ED.canvas; if (!c || c.__fsTools) return; c.__fsTools = true;
    c.on('after:render', () => {
      if (!ED.grid.on || !ED.section()) return;
      const s = ED.section(); const z = c.getZoom(); const g = ED.grid.size; if (g * z < 6) return;
      const ctx = c.getContext(); ctx.save(); ctx.lineWidth = 1;
      for (let x = 0, i = 0; x <= s.width; x += g, i++) { ctx.strokeStyle = i % 5 === 0 ? 'rgba(45,212,191,.38)' : 'rgba(128,140,160,.22)'; ctx.beginPath(); ctx.moveTo(Math.round(x * z) + .5, 0); ctx.lineTo(Math.round(x * z) + .5, s.height * z); ctx.stroke(); }
      for (let y = 0, i = 0; y <= s.height; y += g, i++) { ctx.strokeStyle = i % 5 === 0 ? 'rgba(45,212,191,.38)' : 'rgba(128,140,160,.22)'; ctx.beginPath(); ctx.moveTo(0, Math.round(y * z) + .5); ctx.lineTo(s.width * z, Math.round(y * z) + .5); ctx.stroke(); }
      ctx.restore();
    });
    c.on('object:moving', (e) => {
      if (!ED.grid.snap || !e.target || e.e.altKey) return; const g = ED.grid.size; const o = e.target;
      o.set({ left: Math.round(o.left / g) * g, top: Math.round(o.top / g) * g }); ED.snapLines = [];
    });
  }
  ED.setGrid = (on) => { hook(); ED.grid.on = on; const b = $('#b-grid'); if (b) b.classList.toggle('active', on); if (ED.canvas) ED.canvas.requestRenderAll(); const t = $('#t-grid'); if (t) t.checked = on; };
  ED.on('section', () => {
    hook();
    const h = $('#canvas-host'); if (h) { h.classList.remove('sec-in'); void h.offsetWidth; h.classList.add('sec-in'); }
  });
  const gb = $('#b-grid'); if (gb) gb.onclick = () => ED.setGrid(!ED.grid.on);
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; const t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    if (e.key === 'g' || e.key === 'G') { e.preventDefault(); ED.setGrid(!ED.grid.on); }
  });

  // pulse the Save button after a manual save
  const baseSave = ED.save;
  if (baseSave) ED.save = async function (...a) {
    const r = await baseSave.apply(this, a); const b = $('#b-save');
    if (b && !(a[0] && a[0].auto)) { b.classList.remove('save-pulse'); void b.offsetWidth; b.classList.add('save-pulse'); }
    return r;
  };

  // ---------------------------------------------------------------- tools
  ED.tools = {
    async eyedropper() {
      if (!window.EyeDropper) return FS.toast('Your browser has no eyedropper. Try Chrome or Edge.', 'err');
      try {
        const { sRGBHex } = await new window.EyeDropper().open();
        ED.rememberColor(sRGBHex);
        if (ED.activeList().length && !guard()) { ED.setFill(sRGBHex); ED.renderProps(); FS.toast(`Applied ${sRGBHex}`, 'ok'); }
        else FS.toast(`Picked ${sRGBHex}. New shapes will use it.`, 'ok');
      } catch { /* cancelled */ }
    },
    swapColours() {
      withSel(1, (list) => { list.forEach((o) => { const f = o.fill; const s = o.stroke; o.set({ fill: s || 'rgba(0,0,0,0)', stroke: typeof f === 'string' ? f : null }); if (!(o.strokeWidth > 0)) o.set('strokeWidth', 4); }); });
    },
    replaceColour(from, to) {
      if (guard()) return; const a = norm(from); if (!a) return FS.toast('Pick a colour to replace', 'err'); let n = 0;
      const walk = (o) => {
        if (o.type === 'group' && !o.fsKind) o.getObjects().forEach(walk);
        if (typeof o.fill === 'string' && norm(o.fill) === a) { o.set('fill', to); n++; }
        if (typeof o.stroke === 'string' && norm(o.stroke) === a) { o.set('stroke', to); n++; }
      };
      ED.canvas.getObjects().forEach(walk);
      if (!n) return FS.toast('That colour is not used in this section');
      ED.rememberColor(to); done(); FS.toast(`Replaced ${n} colour${n === 1 ? '' : 's'}`, 'ok');
    },
    alignObjects(how) {
      withSel(2, (list) => {
        const r = list.map((o) => o.getBoundingRect(true, true));
        const L = Math.min(...r.map((b) => b.left)); const R = Math.max(...r.map((b) => b.left + b.width));
        const T = Math.min(...r.map((b) => b.top)); const B = Math.max(...r.map((b) => b.top + b.height));
        list.forEach((o, i) => {
          const b = r[i]; let dx = 0; let dy = 0;
          if (how === 'left') dx = L - b.left; if (how === 'center') dx = (L + R) / 2 - (b.left + b.width / 2); if (how === 'right') dx = R - (b.left + b.width);
          if (how === 'top') dy = T - b.top; if (how === 'middle') dy = (T + B) / 2 - (b.top + b.height / 2); if (how === 'bottom') dy = B - (b.top + b.height);
          o.set({ left: o.left + dx, top: o.top + dy });
        });
      });
    },
    distribute(axis) {
      withSel(3, (list) => {
        const h = axis === 'h';
        const items = list.map((o) => ({ o, b: o.getBoundingRect(true, true) })).sort((p, q) => (h ? p.b.left - q.b.left : p.b.top - q.b.top));
        const start = h ? items[0].b.left : items[0].b.top; const last = items[items.length - 1].b;
        const end = h ? last.left + last.width : last.top + last.height;
        const total = items.reduce((s, i) => s + (h ? i.b.width : i.b.height), 0); const gap = (end - start - total) / (items.length - 1);
        let pos = start;
        items.forEach(({ o, b }) => { const d = pos - (h ? b.left : b.top); o.set(h ? { left: o.left + d } : { top: o.top + d }); pos += (h ? b.width : b.height) + gap; });
      });
    },
    centreInTemplate() {
      withSel(1, (list) => {
        const c = ED.center(); const sel = list.length > 1 ? new fabric.ActiveSelection(list, { canvas: ED.canvas }) : null;
        const t = sel || list[0]; const b = t.getBoundingRect(true, true);
        const dx = c.x - (b.left + b.width / 2); const dy = c.y - (b.top + b.height / 2);
        t.set({ left: t.left + dx, top: t.top + dy }); t.setCoords(); if (sel) ED.canvas.discardActiveObject();
      });
    },
    rotate(deg) {
      if (guard()) return; const a = ED.active(); if (!a || a.locked) return FS.toast('Select an object first');
      const c = a.getCenterPoint(); a.rotate((((a.angle || 0) + deg) % 360 + 360) % 360); a.setPositionByOrigin(c, 'center', 'center'); a.setCoords(); done();
    },
    async mirrorCopy() {
      if (guard()) return; const list = ED.activeList().filter((o) => !o.locked);
      if (!list.length) return FS.toast('Select an object first');
      const W = ED.section().width; ED.canvas.discardActiveObject(); const out = [];
      for (const o of list) {
        const c = await clone(o); c.set('flipX', !c.flipX);
        const p = c.getCenterPoint(); c.setPositionByOrigin(new fabric.Point(W - p.x, p.y), 'center', 'center'); c.setCoords(); ED.canvas.add(c); out.push(c);
      }
      if (out.length > 1) ED.canvas.setActiveObject(new fabric.ActiveSelection(out, { canvas: ED.canvas })); else ED.canvas.setActiveObject(out[0]);
      done(); FS.toast('Mirrored copy added', 'ok');
    },
    async repeat({ count, gx, gy, rot }) {
      if (guard()) return; const list = ED.activeList().filter((o) => !o.locked);
      if (!list.length) return FS.toast('Select an object first');
      count = Math.max(1, Math.min(60, Math.round(count) || 1)); ED.canvas.discardActiveObject(); const out = [];
      for (let i = 1; i <= count; i++) for (const o of list) {
        const c = await clone(o); const p = c.getCenterPoint();
        c.rotate(((c.angle || 0) + rot * i) % 360); c.setPositionByOrigin(new fabric.Point(p.x + gx * i, p.y + gy * i), 'center', 'center'); c.setCoords(); ED.canvas.add(c); out.push(c);
      }
      ED.canvas.setActiveObject(new fabric.ActiveSelection(out, { canvas: ED.canvas })); done(); FS.toast(`Added ${out.length} cop${out.length === 1 ? 'y' : 'ies'}`, 'ok');
    },
    selectAll() { ED.selectAll(); },
    deselect() { ED.canvas.discardActiveObject(); ED.canvas.requestRenderAll(); ED.emit('selection'); },
    lockAll(v) { if (guard()) return; ED.canvas.discardActiveObject(); ED.canvas.getObjects().forEach((o) => ED.setLocked(o, v)); done(); FS.toast(v ? 'Everything locked' : 'Everything unlocked', 'ok'); },
    showAll() { if (guard()) return; ED.canvas.getObjects().forEach((o) => { o.visible = true; }); done(); FS.toast('All layers shown', 'ok'); },
  };

  // ---------------------------------------------------------------- Tools panel
  const btn = (id, icon, label, extra = '') => `<button class="btn sm tool-btn" data-tool="${id}" ${extra}>${I(icon, 20)}<span>${label}</span></button>`;
  const html = async () => `
    <h3>Tools</h3>
    <p class="small muted">Precision helpers for the selected objects. Tools that need a selection switch on when you select something.</p>

    <div class="prop-group"><b>Colour</b>
      <div class="tool-grid">
        ${btn('eyedropper', 'eyedropper', 'Eyedropper', window.EyeDropper ? '' : 'disabled title="Not supported in this browser"')}
        ${btn('swapColours', 'swap', 'Swap fill and stroke', 'data-needs="1"')}
      </div>
      <div class="row" style="margin-top:10px;align-items:end">
        <div><label class="f">Replace</label><input type="color" id="rc-from" value="${hex6(ED.lastColor || '#ffffff')}"></div>
        <div><label class="f">With</label><input type="color" id="rc-to" value="#2dd4bf"></div>
        <button class="btn sm grow" id="rc-go">${I('replace', 16)} Replace in section</button>
      </div>
    </div>

    <div class="prop-group"><b>Grid and snapping</b>
      <label class="f"><input type="checkbox" id="t-grid" ${ED.grid.on ? 'checked' : ''}> Show grid <span class="dim">(G)</span></label>
      <label class="f" style="margin-top:6px"><input type="checkbox" id="t-snap" ${ED.grid.snap ? 'checked' : ''}> Snap to grid <span class="dim">(hold Alt to skip)</span></label>
      <div class="row" style="margin-top:8px;align-items:center"><label class="f" style="margin:0">Grid size</label>
        <select id="t-gs" style="max-width:120px">${[10, 20, 25, 50, 100, 200].map((n) => `<option ${n === ED.grid.size ? 'selected' : ''}>${n}</option>`).join('')}</select><span class="small dim">px</span></div>
    </div>

    <div class="prop-group"><b>Align objects to each other</b>
      <div class="tool-grid six">${[['left', 'alignLeft'], ['center', 'alignCenter'], ['right', 'alignRight'], ['top', 'alignTop'], ['middle', 'alignMiddle'], ['bottom', 'alignBottom']].map(([k, i]) => `<button class="btn sm icon tool-btn" data-align="${k}" data-needs="2" title="Align ${k}" aria-label="Align ${k}">${I(i, 16)}</button>`).join('')}</div>
      <div class="tool-grid" style="margin-top:8px">${btn('distH', 'distH', 'Distribute horizontally', 'data-needs="3"')}${btn('distV', 'distV', 'Distribute vertically', 'data-needs="3"')}</div>
    </div>

    <div class="prop-group"><b>Place and rotate</b>
      <div class="tool-grid">
        ${btn('centreInTemplate', 'target', 'Centre in template area', 'data-needs="1"')}
        ${btn('mirrorCopy', 'mirror', 'Mirror copy across section', 'data-needs="1"')}
        ${btn('rot-90', 'rotateCcw', 'Rotate 90 left', 'data-needs="1"')}
        ${btn('rot90', 'rotateCw', 'Rotate 90 right', 'data-needs="1"')}
        ${btn('rot-15', 'rotateCcw', 'Rotate 15 left', 'data-needs="1"')}
        ${btn('rot15', 'rotateCw', 'Rotate 15 right', 'data-needs="1"')}
      </div>
    </div>

    <div class="prop-group"><b>Repeat selection</b>
      <div class="fields">
        <div><label>Copies</label><input type="number" id="rp-n" min="1" max="60" value="3"></div>
        <div><label>Rotate each °</label><input type="number" id="rp-r" value="0"></div>
        <div><label>Gap X px</label><input type="number" id="rp-x" value="120"></div>
        <div><label>Gap Y px</label><input type="number" id="rp-y" value="0"></div>
      </div>
      <button class="btn sm" id="rp-go" data-needs="1" style="margin-top:8px;width:100%">${I('repeat', 16)} Create copies</button>
    </div>

    <div class="prop-group"><b>Selection and layers</b>
      <div class="tool-grid">
        ${btn('selectAll', 'selectAll', 'Select all')}${btn('deselect', 'deselect', 'Deselect')}
        ${btn('lockAll', 'lockAll', 'Lock everything')}${btn('unlockAll', 'unlock', 'Unlock everything')}
        ${btn('showAll', 'eyeAll', 'Show all layers')}
      </div>
    </div>`;

  const refresh = (p) => {
    const n = ED.activeList().length;
    p.querySelectorAll('[data-needs]').forEach((b) => { b.disabled = n < Number(b.dataset.needs); });
  };
  const bind = (p) => {
    refresh(p);
    p.addEventListener('click', (e) => {
      const b = e.target.closest('[data-tool],[data-align]'); if (!b || b.disabled) return;
      if (b.dataset.align) return ED.tools.alignObjects(b.dataset.align);
      const k = b.dataset.tool;
      if (k === 'distH') return ED.tools.distribute('h'); if (k === 'distV') return ED.tools.distribute('v');
      if (k === 'unlockAll') return ED.tools.lockAll(false); if (k === 'lockAll') return ED.tools.lockAll(true);
      if (k.startsWith('rot')) return ED.tools.rotate(Number(k.slice(3)));
      if (ED.tools[k]) ED.tools[k]();
    });
    $('#rc-go', p).onclick = () => ED.tools.replaceColour($('#rc-from', p).value, $('#rc-to', p).value);
    $('#t-grid', p).onchange = (e) => ED.setGrid(e.target.checked);
    $('#t-snap', p).onchange = (e) => { ED.grid.snap = e.target.checked; if (e.target.checked && !ED.grid.on) ED.setGrid(true); };
    $('#t-gs', p).onchange = (e) => { ED.grid.size = Number(e.target.value); ED.canvas.requestRenderAll(); };
    $('#rp-go', p).onclick = () => ED.tools.repeat({ count: Number($('#rp-n', p).value), gx: Number($('#rp-x', p).value) || 0, gy: Number($('#rp-y', p).value) || 0, rot: Number($('#rp-r', p).value) || 0 });
  };
  ED.on('selection', () => { const p = $('#panel'); if (p && p.querySelector('[data-needs]')) refresh(p); });

  ED.registerPanel({
    key: 'tools', label: 'Tools', after: 'colours', html, bind,
    svg: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4Z"/>',
  });

  // ---------------------------------------------------------------- Effects group in Properties
  const baseProps = ED.renderProps;
  ED.renderProps = function () {
    baseProps.apply(this, arguments);
    const body = $('#right-body'); const a = ED.active(); if (!body || !a || !$('#p-x', body)) return;
    const list = ED.activeList(); const sh = a.shadow; const isRect = a.type === 'rect' && list.length === 1;
    const wrap = document.createElement('div'); wrap.className = 'prop-group'; wrap.id = 'fx-group';
    wrap.innerHTML = `<b>Effects</b>
      <label class="f"><input type="checkbox" id="fx-sh" ${sh ? 'checked' : ''}> Drop shadow</label>
      <div class="fx-shadow ${sh ? '' : 'off'}">
        <div class="fields" style="margin-top:8px">
          <div><label>Blur</label><input type="number" id="fx-bl" min="0" max="200" value="${sh ? Math.round(sh.blur) : 12}"></div>
          <div><label>Colour</label><input type="color" id="fx-sc" value="${hex6(sh && sh.color || '#000000')}"></div>
          <div><label>Offset X</label><input type="number" id="fx-ox" value="${sh ? Math.round(sh.offsetX) : 6}"></div>
          <div><label>Offset Y</label><input type="number" id="fx-oy" value="${sh ? Math.round(sh.offsetY) : 6}"></div>
        </div>
      </div>
      ${isRect ? `<div style="margin-top:10px"><label class="f">Corner radius <span class="dim" id="fx-rv">${Math.round(a.rx || 0)}</span></label><input type="range" id="fx-rx" min="0" max="${Math.max(1, Math.round(Math.min(a.width, a.height) / 2))}" value="${Math.round(a.rx || 0)}"></div>` : ''}
      <label class="f" style="margin-top:10px"><input type="checkbox" id="fx-dash" ${a.strokeDashArray ? 'checked' : ''}> Dashed outline</label>`;
    body.appendChild(wrap);
    const applyShadow = (commit) => {
      if (guard()) return; const on = $('#fx-sh', wrap).checked; wrap.querySelector('.fx-shadow').classList.toggle('off', !on);
      list.forEach((o) => o.set('shadow', on ? new fabric.Shadow({ color: toRgba($('#fx-sc', wrap).value, .55), blur: Number($('#fx-bl', wrap).value) || 0, offsetX: Number($('#fx-ox', wrap).value) || 0, offsetY: Number($('#fx-oy', wrap).value) || 0 }) : null));
      ED.canvas.requestRenderAll(); if (commit) ED.commit();
    };
    ['#fx-sh', '#fx-bl', '#fx-sc', '#fx-ox', '#fx-oy'].forEach((s) => { const el = $(s, wrap); el.oninput = () => applyShadow(false); el.onchange = () => applyShadow(true); });
    const rx = $('#fx-rx', wrap);
    if (rx) { rx.oninput = () => { a.set({ rx: Number(rx.value), ry: Number(rx.value) }); $('#fx-rv', wrap).textContent = rx.value; ED.canvas.requestRenderAll(); }; rx.onchange = () => ED.commit(); }
    $('#fx-dash', wrap).onchange = (e) => {
      if (guard()) return;
      list.forEach((o) => { if (e.target.checked) { const w = Math.max(2, o.strokeWidth || 4); if (!(o.strokeWidth > 0)) { o.set({ strokeWidth: 4, stroke: typeof o.fill === 'string' ? o.fill : '#ffffff' }); } o.set('strokeDashArray', [w * 2, w * 2]); } else o.set('strokeDashArray', null); });
      ED.canvas.requestRenderAll(); ED.commit();
    };
  };
})();
