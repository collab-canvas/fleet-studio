/* FleetStudio editor core: canvas, sections, history, objects, autosave */
(function () {
  const ED = (window.ED = {
    pid: null, meta: null, data: null, rev: 1, vehicle: null, canvas: null, activeKey: null,
    zoom: 1, fit: true, guides: true, guideOpacity: 0.6, histories: {}, histIdx: {}, loading: false,
    dirty: false, saving: false, clipboard: null, listeners: {}, snapLines: [], recent: [], fontsLoaded: new Set(), customFonts: [],
  });
  const PROPS = ['name', 'locked', 'lockMovementX', 'lockMovementY', 'lockRotation', 'lockScalingX', 'lockScalingY', 'hasControls', 'fsKind', 'fsSrc', 'selectable', 'evented'];
  ED.PROPS = PROPS;
  ED.on = (ev, fn) => { (ED.listeners[ev] = ED.listeners[ev] || []).push(fn); };
  ED.emit = (ev, ...a) => (ED.listeners[ev] || []).forEach((fn) => { try { fn(...a); } catch (e) { console.error(e); } });
  const $ = (s) => document.querySelector(s);

  ED.FONTS = ['Arial', 'Arial Black', 'Helvetica', 'Impact', 'Verdana', 'Georgia', 'Times New Roman', 'Courier New', 'Trebuchet MS', 'Oswald', 'Bebas Neue', 'Anton', 'Montserrat', 'Roboto Condensed', 'Teko', 'Space Grotesk', 'Inter'];
  ED.PALETTE = ['#ffffff', '#f4f6f8', '#c5cad2', '#808790', '#2b2f36', '#10131a', '#14307a', '#1b4faf', '#56a8e8', '#2dd4bf', '#1c8a4e', '#9be000', '#ffd400', '#ff9d00', '#ff7a00', '#c1121f', '#6e1423', '#6a3fb0', '#e86aa6', '#d4af37', '#c9b690', '#5a3d26'];

  ED.section = (key) => ED.data.sections[key || ED.activeKey];
  ED.bbox = (key) => { const s = ED.section(key); return s.bbox && s.bbox.w ? s.bbox : { x: 0, y: 0, w: s.width, h: s.height }; };
  ED.objectCount = (key) => { if (key === ED.activeKey && ED.canvas) return ED.canvas.getObjects().length; const s = ED.section(key); return s ? s.canvas.objects.length : 0; };

  // ------------------------------------------------------------------ fonts
  ED.ensureFont = async (family) => {
    if (!family || ED.fontsLoaded.has(family)) return;
    ED.fontsLoaded.add(family);
    try { await document.fonts.load(`700 40px "${family}"`); await document.fonts.load(`400 40px "${family}"`); } catch { /* ignore */ }
  };
  ED.loadCustomFonts = async () => {
    try {
      const d = await FS.api('/api/fonts');
      for (const f of d.fonts) {
        if (!ED.customFonts.find((x) => x.family === f.family)) {
          const face = new FontFace(f.family, `url(${f.url})`); await face.load(); document.fonts.add(face); ED.customFonts.push(f); ED.fontsLoaded.add(f.family);
        }
      }
    } catch (e) { /* not signed in yet, or no fonts */ }
  };
  ED.allFonts = () => [...ED.FONTS, ...ED.customFonts.map((f) => f.family)];
  ED.preloadFontsIn = async (objects) => {
    const fams = new Set();
    (function walk(list) { (list || []).forEach((o) => { if (o.fontFamily) fams.add(String(o.fontFamily).replace(/['"]/g, '')); if (o.objects) walk(o.objects); }); })(objects);
    await Promise.all([...fams].map((f) => ED.ensureFont(f)));
  };

  // ------------------------------------------------------------------ canvas lifecycle
  ED.initCanvas = () => {
    const c = (ED.canvas = new fabric.Canvas('c', { preserveObjectStacking: true, fireRightClick: true, stopContextMenu: true, selectionColor: 'rgba(45,212,191,.12)', selectionBorderColor: '#2dd4bf', backgroundColor: null }));
    fabric.Object.prototype.set({ borderColor: '#2dd4bf', cornerColor: '#ffffff', cornerStrokeColor: '#2dd4bf', cornerStyle: 'circle', transparentCorners: false, cornerSize: 11, borderScaleFactor: 1.5, padding: 0 });
    c.on('object:added', () => { if (!ED.loading) { ED.commit(); } ED.emit('objects'); });
    c.on('object:removed', () => { if (!ED.loading) ED.commit(); ED.emit('objects'); });
    c.on('object:modified', () => { ED.commit(); ED.emit('objects'); ED.emit('selection'); });
    c.on('text:changed', () => ED.commitSoon());
    c.on('selection:created', () => ED.emit('selection'));
    c.on('selection:updated', () => ED.emit('selection'));
    c.on('selection:cleared', () => ED.emit('selection'));
    c.on('object:moving', onMoving);
    c.on('object:scaling', () => ED.emit('selection'));
    c.on('object:rotating', () => ED.emit('selection'));
    c.on('mouse:up', () => { ED.snapLines = []; c.requestRenderAll(); });
    c.on('after:render', drawSnapLines);
    c.on('mouse:down', (e) => { if (e.button === 3 && e.target) { c.setActiveObject(e.target); ED.emit('contextmenu', e.e); } });
    return c;
  };

  function drawSnapLines() {
    const c = ED.canvas; if (!ED.snapLines.length) return;
    const ctx = c.getContext(); const z = c.getZoom();
    ctx.save(); ctx.strokeStyle = '#ff3ea5'; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
    for (const l of ED.snapLines) { ctx.beginPath(); if (l.v !== undefined) { ctx.moveTo(l.v * z, 0); ctx.lineTo(l.v * z, c.getHeight()); } else { ctx.moveTo(0, l.h * z); ctx.lineTo(c.getWidth(), l.h * z); } ctx.stroke(); }
    ctx.restore();
  }

  /** Snap to canvas edges/centre, content-box edges/centre and other objects (8 screen px). */
  function onMoving(e) {
    const c = ED.canvas; const o = e.target; if (!o || e.e.altKey) { ED.snapLines = []; return; }
    const z = c.getZoom(); const th = 8 / z; const W = ED.section().width; const H = ED.section().height; const bb = ED.bbox();
    const r = o.getBoundingRect(true, true);
    const xs = [0, W / 2, W, bb.x, bb.x + bb.w / 2, bb.x + bb.w]; const ys = [0, H / 2, H, bb.y, bb.y + bb.h / 2, bb.y + bb.h];
    const sel = o.type === 'activeSelection' ? o.getObjects() : [o];
    c.getObjects().forEach((t) => { if (sel.includes(t) || !t.visible) return; const b = t.getBoundingRect(true, true); xs.push(b.left, b.left + b.width / 2, b.left + b.width); ys.push(b.top, b.top + b.height / 2, b.top + b.height); });
    const mine = { x: [r.left, r.left + r.width / 2, r.left + r.width], y: [r.top, r.top + r.height / 2, r.top + r.height] };
    let dx = null; let dy = null; const lines = [];
    for (const m of mine.x) for (const t of xs) { const d = t - m; if (Math.abs(d) < th && (dx === null || Math.abs(d) < Math.abs(dx))) { dx = d; lines[0] = { v: t }; } }
    for (const m of mine.y) for (const t of ys) { const d = t - m; if (Math.abs(d) < th && (dy === null || Math.abs(d) < Math.abs(dy))) { dy = d; lines[1] = { h: t }; } }
    if (dx !== null) o.left += dx; if (dy !== null) o.top += dy;
    ED.snapLines = lines.filter(Boolean); o.setCoords(); ED.emit('selection');
  }

  ED.setZoom = (z, { keepFit = false } = {}) => {
    const s = ED.section(); if (!s) return;
    z = Math.max(0.05, Math.min(6, z)); ED.zoom = z; if (!keepFit) ED.fit = false;
    ED.canvas.setZoom(z); ED.canvas.setDimensions({ width: Math.round(s.width * z), height: Math.round(s.height * z) });
    $('#z-pct').textContent = Math.round(z * 100) + '%';
  };
  ED.zoomFit = () => {
    const s = ED.section(); const st = $('#stage'); if (!s) return;
    const z = Math.min((st.clientWidth - 80) / s.width, (st.clientHeight - 80) / s.height);
    ED.fit = true; ED.setZoom(z, { keepFit: true });
  };

  ED.setGuides = (on) => {
    ED.guides = on; const b = $('#b-guides'); if (b) b.classList.toggle('active', on);
    applyOverlay();
  };
  function applyOverlay() {
    const c = ED.canvas; const s = ED.section(); if (!s) return;
    if (!ED.guides) { c.overlayImage = null; c.requestRenderAll(); return; }
    const url = `/api/template-versions/${s.versionId}/image`; const key = ED.activeKey;
    fabric.Image.fromURL(url, (img) => {
      if (key !== ED.activeKey || !ED.guides) return;
      img.set({ selectable: false, evented: false, opacity: ED.guideOpacity });
      c.setOverlayImage(img, () => c.requestRenderAll());
    }, { crossOrigin: 'anonymous' });
  }
  ED.setGuideOpacity = (v) => { ED.guideOpacity = v; if (ED.canvas.overlayImage) { ED.canvas.overlayImage.set('opacity', v); ED.canvas.requestRenderAll(); } };

  // ------------------------------------------------------------------ sections
  ED.snapshot = () => { const j = ED.canvas.toJSON(PROPS); return { version: j.version, objects: j.objects }; };
  ED.storeActive = () => { if (ED.activeKey && ED.canvas) ED.data.sections[ED.activeKey].canvas = ED.snapshot(); };

  ED.loadSection = (key) => new Promise(async (resolve) => {
    if (ED.activeKey && ED.canvas) { ED.canvas.discardActiveObject(); ED.storeActive(); }
    ED.activeKey = key; ED.data.activeSection = key;
    const s = ED.section(); ED.loading = true;
    await ED.preloadFontsIn(s.canvas.objects);
    ED.canvas.clear(); ED.canvas.backgroundColor = null;
    ED.canvas.loadFromJSON({ version: s.canvas.version, objects: s.canvas.objects }, () => {
      ED.canvas.getObjects().forEach(applyLock);
      ED.loading = false; ED.setZoom(ED.fit ? 1 : ED.zoom, { keepFit: true });
      if (ED.fit) ED.zoomFit();
      applyOverlay(); ED.canvas.renderAll();
      if (!ED.histories[key]) { ED.histories[key] = [JSON.stringify(ED.snapshot())]; ED.histIdx[key] = 0; }
      ED.emit('section'); ED.emit('objects'); ED.emit('selection'); resolve();
    });
  });

  function applyLock(o) {
    if (o.locked) o.set({ lockMovementX: true, lockMovementY: true, lockRotation: true, lockScalingX: true, lockScalingY: true, hasControls: false, selectable: true });
    else o.set({ lockMovementX: false, lockMovementY: false, lockRotation: false, lockScalingX: false, lockScalingY: false, hasControls: true });
  }
  ED.applyLock = applyLock;

  // ------------------------------------------------------------------ history + autosave
  let commitTimer = null;
  ED.commitSoon = () => { clearTimeout(commitTimer); commitTimer = setTimeout(ED.commit, 400); };
  ED.commit = () => {
    if (ED.loading || !ED.activeKey) return;
    clearTimeout(commitTimer);
    const key = ED.activeKey; const snap = JSON.stringify(ED.snapshot());
    const h = ED.histories[key] || (ED.histories[key] = []); const i = ED.histIdx[key] ?? -1;
    if (h[i] === snap) return;
    h.splice(i + 1); h.push(snap); if (h.length > 80) h.shift(); ED.histIdx[key] = h.length - 1;
    ED.markDirty(); ED.emit('history');
  };
  ED.canUndo = () => (ED.histIdx[ED.activeKey] || 0) > 0;
  ED.canRedo = () => { const h = ED.histories[ED.activeKey]; return !!h && ED.histIdx[ED.activeKey] < h.length - 1; };
  ED.restoreHistory = async (delta) => {
    const key = ED.activeKey; const h = ED.histories[key]; const i = ED.histIdx[key] + delta;
    if (!h || i < 0 || i >= h.length) return;
    ED.histIdx[key] = i; const j = JSON.parse(h[i]); ED.loading = true; ED.canvas.discardActiveObject();
    await ED.preloadFontsIn(j.objects);
    ED.canvas.loadFromJSON(j, () => { ED.canvas.getObjects().forEach(applyLock); ED.loading = false; applyOverlay(); ED.canvas.renderAll(); ED.markDirty(); ED.emit('objects'); ED.emit('selection'); ED.emit('history'); });
  };
  ED.undo = () => ED.restoreHistory(-1);
  ED.redo = () => ED.restoreHistory(1);

  let saveTimer = null;
  ED.markDirty = () => {
    ED.dirty = true; setState('Unsaved changes…');
    try { localStorage.setItem(`fs-backup-${ED.pid}`, JSON.stringify({ t: Date.now(), rev: ED.rev, data: (ED.storeActive(), ED.data) })); } catch { /* storage may be unavailable */ }
    clearTimeout(saveTimer); saveTimer = setTimeout(() => ED.save({ auto: true }), 1800);
    ED.emit('dirty');
  };
  function setState(t, cls) { const el = $('#save-state'); if (el) { el.textContent = t; el.style.color = cls === 'err' ? 'var(--danger)' : ''; } }
  let lastThumb = 0;
  ED.thumbnail = () => { try { const c = ED.canvas; return c.toDataURL({ format: 'png', multiplier: Math.min(1, 640 / c.getWidth()) }); } catch { return null; } };

  ED.save = async ({ auto = false, force = false } = {}) => {
    if (ED.saving) { ED.saveAgain = true; return; }
    if (!ED.dirty && auto) return;
    ED.saving = true; clearTimeout(saveTimer); setState('Saving…');
    try {
      ED.storeActive();
      const payload = { data: ED.data, rev: force ? undefined : ED.rev };
      if (!auto || Date.now() - lastThumb > 30000) { payload.thumbnail = ED.thumbnail(); lastThumb = Date.now(); }
      const r = await FS.api(`/api/projects/${ED.pid}`, { method: 'PUT', json: payload });
      ED.rev = r.rev; ED.dirty = false; setState('Saved ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      try { localStorage.removeItem(`fs-backup-${ED.pid}`); } catch { /* ignore */ }
      if (!auto) FS.toast('Project saved', 'ok');
    } catch (e) {
      if (e.status === 409) { setState('Out of sync', 'err'); ED.conflict(); }
      else { setState('Save failed - retrying', 'err'); if (!auto) FS.toast(e.message, 'err'); clearTimeout(saveTimer); saveTimer = setTimeout(() => ED.save({ auto: true }), 8000); }
    } finally { ED.saving = false; if (ED.saveAgain) { ED.saveAgain = false; ED.markDirty(); } }
  };
  ED.conflict = () => {
    clearTimeout(saveTimer);
    const m = FS.modal(`<h2>This project changed somewhere else</h2><p class="muted">It was saved from another tab or device after you opened it. Nothing has been overwritten yet.</p><div class="stack"><button class="btn primary" data-x="keep">Keep my version (overwrite the other one)</button><button class="btn" data-x="copy">Save my version as a new project</button><button class="btn" data-x="reload">Discard my changes and reload</button></div>`);
    m.el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-x]'); if (!b) return; m.close();
      if (b.dataset.x === 'keep') { try { const cur = await FS.api(`/api/projects/${ED.pid}`); ED.rev = cur.project.rev; ED.dirty = true; ED.save({ force: false }); } catch (er) { FS.toast(er.message, 'err'); } }
      else if (b.dataset.x === 'copy') { ED.storeActive(); const d = await FS.api(`/api/projects/${ED.pid}/duplicate`, { method: 'POST' }); await FS.api(`/api/projects/${d.project.id}`, { method: 'PUT', json: { data: ED.data } }); ED.dirty = false; location.href = `/editor/${d.project.id}`; }
      else { ED.dirty = false; try { localStorage.removeItem(`fs-backup-${ED.pid}`); } catch { /* ignore */ } location.reload(); }
    });
  };

  // ------------------------------------------------------------------ object factory
  const addObj = (o, { select = true, name } = {}) => {
    if (name) o.set('name', name);
    ED.canvas.add(o); if (select) { ED.canvas.setActiveObject(o); } ED.canvas.requestRenderAll(); return o;
  };
  ED.add = addObj;
  ED.center = () => { const b = ED.bbox(); return { x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h }; };
  const base = (extra = {}) => ({ fill: '#2dd4bf', strokeUniform: true, ...extra });

  ED.addShape = (kind, opts = {}) => {
    const c = ED.center(); const s = Math.min(c.w, c.h) * 0.25; const fill = opts.fill || ED.lastColor || '#2dd4bf';
    let o;
    const common = base({ left: c.x, top: c.y, originX: 'center', originY: 'center', fill });
    switch (kind) {
      case 'rect': o = new fabric.Rect({ ...common, width: s * 1.6, height: s }); break;
      case 'rounded': o = new fabric.Rect({ ...common, width: s * 1.6, height: s, rx: s * 0.2, ry: s * 0.2 }); break;
      case 'circle': o = new fabric.Circle({ ...common, radius: s / 2 }); break;
      case 'ellipse': o = new fabric.Ellipse({ ...common, rx: s * 0.8, ry: s * 0.5 }); break;
      case 'triangle': o = new fabric.Triangle({ ...common, width: s, height: s }); break;
      case 'ring': o = new fabric.Circle({ ...common, radius: s / 2, fill: 'rgba(0,0,0,0)', stroke: fill, strokeWidth: s * 0.12 }); break;
      case 'diamond': o = new fabric.Polygon([{ x: 0, y: -s / 2 }, { x: s / 2, y: 0 }, { x: 0, y: s / 2 }, { x: -s / 2, y: 0 }], common); break;
      case 'hexagon': o = new fabric.Polygon([0, 1, 2, 3, 4, 5].map((i) => ({ x: Math.cos(Math.PI / 3 * i) * s / 2, y: Math.sin(Math.PI / 3 * i) * s / 2 })), common); break;
      case 'star': o = new fabric.Polygon(Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? s * 0.22 : s * 0.5; const a = -Math.PI / 2 + i * Math.PI / 5; return { x: Math.cos(a) * r, y: Math.sin(a) * r }; }), common); break;
      case 'shield': o = new fabric.Path('M0 -50 L40 -36 L40 6 Q40 36 0 54 Q-40 36 -40 6 L-40 -36 Z', { ...common, scaleX: s / 100, scaleY: s / 100 }); break;
      case 'arrow': o = new fabric.Polygon([{ x: -50, y: -14 }, { x: 10, y: -14 }, { x: 10, y: -34 }, { x: 52, y: 0 }, { x: 10, y: 34 }, { x: 10, y: 14 }, { x: -50, y: 14 }], { ...common, scaleX: s / 100 * 1.4, scaleY: s / 100 * 1.4 }); break;
      case 'plus': o = new fabric.Polygon([{ x: -12, y: -40 }, { x: 12, y: -40 }, { x: 12, y: -12 }, { x: 40, y: -12 }, { x: 40, y: 12 }, { x: 12, y: 12 }, { x: 12, y: 40 }, { x: -12, y: 40 }, { x: -12, y: 12 }, { x: -40, y: 12 }, { x: -40, y: -12 }, { x: -12, y: -12 }], { ...common, scaleX: s / 80, scaleY: s / 80 }); break;
      case 'chevron': o = new fabric.Polygon([{ x: -50, y: -30 }, { x: 0, y: -30 }, { x: 50, y: 0 }, { x: 0, y: 30 }, { x: -50, y: 30 }, { x: -20, y: 0 }], { ...common, scaleX: s / 100 * 1.4, scaleY: s / 100 * 1.4 }); break;
      case 'crest': o = new fabric.Path('M0 -52 Q30 -44 44 -46 L44 4 Q44 34 0 56 Q-44 34 -44 4 L-44 -46 Q-30 -44 0 -52 Z', { ...common, stroke: '#ffffff', strokeWidth: 4, scaleX: s / 100, scaleY: s / 100 }); break;
      default: return null;
    }
    return addObj(o, { name: opts.name || kind[0].toUpperCase() + kind.slice(1) });
  };

  ED.addLine = (kind, opts = {}) => {
    const c = ED.center(); const len = c.w * 0.5; const stroke = opts.stroke || ED.lastColor || '#2dd4bf'; const w = Math.max(4, c.h * 0.03);
    let o;
    const common = { stroke, strokeWidth: w, strokeLineCap: 'butt', fill: 'rgba(0,0,0,0)', strokeUniform: true };
    if (kind === 'line') o = new fabric.Line([c.x - len / 2, c.y, c.x + len / 2, c.y], common);
    else if (kind === 'angled') o = new fabric.Line([c.x - len / 2, c.y + c.h * 0.12, c.x + len / 2, c.y - c.h * 0.12], common);
    else if (kind === 'curve') o = new fabric.Path(`M ${c.x - len / 2} ${c.y + c.h * 0.1} Q ${c.x} ${c.y - c.h * 0.25} ${c.x + len / 2} ${c.y + c.h * 0.1}`, common);
    else if (kind === 's-curve') o = new fabric.Path(`M ${c.x - len / 2} ${c.y + c.h * 0.12} C ${c.x - len / 6} ${c.y - c.h * 0.2} ${c.x + len / 6} ${c.y + c.h * 0.2} ${c.x + len / 2} ${c.y - c.h * 0.12}`, common);
    else if (kind === 'dashed') o = new fabric.Line([c.x - len / 2, c.y, c.x + len / 2, c.y], { ...common, strokeDashArray: [w * 3, w * 2] });
    else return null;
    return addObj(o, { name: { line: 'Straight line', angled: 'Angled line', curve: 'Curved line', 's-curve': 'S-curve', dashed: 'Dashed line' }[kind] });
  };

  ED.addText = async (preset = {}) => {
    const c = ED.center(); const font = preset.font || 'Oswald'; await ED.ensureFont(font);
    const t = new fabric.IText(preset.text || 'POLICE', { left: c.x, top: c.y, originX: 'center', originY: 'center', fontFamily: font, fontSize: preset.size || Math.round(c.h * 0.18), fontWeight: preset.weight || '700', fill: preset.fill || ED.lastColor || '#10131a', charSpacing: preset.spacing || 0, textAlign: 'center', strokeUniform: true });
    return addObj(t, { name: 'Text' });
  };

  ED.addImageFromUrl = (url, { fit = 0.5, name = 'Image', at = null } = {}) => new Promise((resolve, reject) => {
    fabric.Image.fromURL(url, (img) => {
      if (!img || !img.width) return reject(new Error('Could not load that image'));
      const c = ED.center(); const sc = Math.min((c.w * fit) / img.width, (c.h * fit) / img.height, 1 * 4);
      img.set({ left: at ? at.x : c.x, top: at ? at.y : c.y, originX: 'center', originY: 'center', scaleX: sc, scaleY: sc, fsKind: 'image', fsSrc: url });
      resolve(addObj(img, { name }));
    }, { crossOrigin: 'anonymous' });
  });

  ED.addSvgFromUrl = async (url, { fit = 0.4, name = 'SVG graphic' } = {}) => {
    const text = await (await fetch(url)).text();
    return new Promise((resolve, reject) => {
      fabric.loadSVGFromString(text, (objs, opts) => {
        if (!objs || !objs.length) return reject(new Error('Could not read that SVG'));
        const g = fabric.util.groupSVGElements(objs, opts); const c = ED.center();
        const sc = Math.min((c.w * fit) / g.width, (c.h * fit) / g.height);
        g.set({ left: c.x, top: c.y, originX: 'center', originY: 'center', scaleX: sc, scaleY: sc, fsKind: 'svg' });
        resolve(addObj(g, { name }));
      });
    });
  };

  /** Stripe generators; all return one editable group (Ungroup to edit pieces). */
  ED.addStripes = (kind, o = {}) => {
    const b = ED.bbox(); const objs = []; const c1 = o.c1 || '#14307a'; const c2 = o.c2 || '#ffd400';
    const thick = (o.thick || 12) / 100 * b.h; const y = b.y + (o.pos ?? 55) / 100 * b.h;
    if (kind === 'band') objs.push(new fabric.Rect({ left: b.x, top: y, width: b.w, height: thick, fill: c1, name: 'Stripe' }));
    else if (kind === 'double') { objs.push(new fabric.Rect({ left: b.x, top: y, width: b.w, height: thick, fill: c1, name: 'Main stripe' })); objs.push(new fabric.Rect({ left: b.x, top: y + thick * 1.35, width: b.w, height: thick * 0.3, fill: c2, name: 'Accent stripe' })); }
    else if (kind === 'checker') {
      const cols = o.cols || 14; const rows = o.rows || 2; const cw = b.w / cols; const rh = thick / rows;
      for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) objs.push(new fabric.Rect({ left: b.x + k * cw, top: y + r * rh, width: cw + 0.5, height: rh + 0.5, fill: (r + k) % 2 ? c2 : c1, name: 'Check' }));
    } else if (kind === 'chevron') {
      const n = o.count || 6; const bh = thick * 3 / n; const w = b.w * 0.5; const x0 = b.x + (b.w - w) / 2;
      for (let i = 0; i < n; i++) { const top = y + i * bh; const pts = o.up ? [[0, bh * 0.5], [0.5, 0], [1, bh * 0.5], [1, bh], [0.5, bh * 0.5], [0, bh]] : [[0, 0], [0.5, bh * 0.5], [1, 0], [1, bh * 0.5], [0.5, bh], [0, bh * 0.5]]; objs.push(new fabric.Polygon(pts.map(([px, py]) => ({ x: x0 + px * w, y: top + py })), { fill: i % 2 ? c2 : c1, name: 'Chevron' })); }
    } else if (kind === 'diagonal') {
      const w = b.w * 0.12; for (let i = 0; i < (o.count || 3); i++) objs.push(new fabric.Polygon([{ x: b.x + b.w * 0.1 + i * w * 1.6, y: b.y + b.h }, { x: b.x + b.w * 0.1 + i * w * 1.6 + w * 1.6, y: b.y + b.h * 0.3 }, { x: b.x + b.w * 0.1 + i * w * 1.6 + w * 2.4, y: b.y + b.h * 0.3 }, { x: b.x + b.w * 0.1 + i * w * 1.6 + w, y: b.y + b.h }], { fill: i % 2 ? c2 : c1, name: 'Slash' }));
    } else if (kind === 'dashed') {
      const n = o.count || 16; const dw = b.w / n; for (let i = 0; i < n; i++) objs.push(new fabric.Rect({ left: b.x + i * dw, top: y, width: dw * 0.6, height: thick * 0.4, fill: c1, name: 'Dash' }));
    } else if (kind === 'wave') {
      const pts = []; const n = 40; for (let i = 0; i <= n; i++) pts.push(`${i ? 'L' : 'M'} ${b.x + i / n * b.w} ${y + Math.sin(i / n * Math.PI * 4) * thick * 0.5}`);
      objs.push(new fabric.Path(pts.join(' '), { stroke: c1, strokeWidth: thick * 0.5, fill: 'rgba(0,0,0,0)', name: 'Wave' }));
    }
    if (!objs.length) return null;
    const g = new fabric.Group(objs, { name: { band: 'Stripe', double: 'Double stripe', checker: 'Checker band', chevron: 'Chevron set', diagonal: 'Diagonal slashes', dashed: 'Dashed stripe', wave: 'Wave stripe' }[kind] });
    return addObj(g);
  };

  // ------------------------------------------------------------------ editing commands
  ED.active = () => ED.canvas.getActiveObject();
  ED.activeList = () => { const a = ED.active(); if (!a) return []; return a.type === 'activeSelection' ? a.getObjects() : [a]; };
  ED.remove = () => { const list = ED.activeList().filter((o) => !o.locked); if (!list.length) return; ED.loading = true; ED.canvas.discardActiveObject(); list.forEach((o) => ED.canvas.remove(o)); ED.loading = false; ED.commit(); ED.emit('objects'); ED.emit('selection'); };
  ED.copy = () => { const a = ED.active(); if (!a) return; a.clone((c) => { ED.clipboard = c; FS.toast('Copied'); }, PROPS); };
  ED.paste = () => {
    if (!ED.clipboard) return; const src = ED.clipboard;
    src.clone((c) => {
      ED.canvas.discardActiveObject(); c.set({ left: c.left + 24, top: c.top + 24, evented: true });
      ED.clipboard.set({ left: ED.clipboard.left + 24, top: ED.clipboard.top + 24 });
      if (c.type === 'activeSelection') { c.canvas = ED.canvas; ED.loading = true; c.forEachObject((o) => ED.canvas.add(o)); ED.loading = false; c.setCoords(); ED.canvas.setActiveObject(c); ED.commit(); ED.emit('objects'); } else { ED.canvas.add(c); ED.canvas.setActiveObject(c); }
      ED.canvas.requestRenderAll();
    }, PROPS);
  };
  ED.duplicate = () => { const a = ED.active(); if (!a) return; a.clone((c) => { ED.canvas.discardActiveObject(); c.set({ left: c.left + 24, top: c.top + 24 }); if (c.type === 'activeSelection') { c.canvas = ED.canvas; ED.loading = true; c.forEachObject((o) => ED.canvas.add(o)); ED.loading = false; c.setCoords(); ED.canvas.setActiveObject(c); ED.commit(); ED.emit('objects'); } else { ED.canvas.add(c); ED.canvas.setActiveObject(c); } ED.canvas.requestRenderAll(); }, PROPS); };
  ED.group = () => { const a = ED.active(); if (!a || a.type !== 'activeSelection') return FS.toast('Select two or more objects to group'); const g = a.toGroup(); g.set('name', 'Group'); ED.canvas.requestRenderAll(); ED.commit(); ED.emit('objects'); ED.emit('selection'); };
  ED.ungroup = () => { const a = ED.active(); if (!a || a.type !== 'group') return FS.toast('Select a group to ungroup'); a.toActiveSelection(); ED.canvas.requestRenderAll(); ED.commit(); ED.emit('objects'); ED.emit('selection'); };
  ED.order = (how) => { const a = ED.active(); if (!a) return; const list = a.type === 'activeSelection' ? a.getObjects() : [a]; const fn = { front: 'bringToFront', back: 'sendToBack', up: 'bringForward', down: 'sendBackwards' }[how]; (how === 'front' || how === 'up' ? list : list.slice().reverse()).forEach((o) => ED.canvas[fn](o)); ED.canvas.requestRenderAll(); ED.commit(); ED.emit('objects'); };
  ED.setLocked = (o, locked) => { o.locked = locked; applyLock(o); if (locked && ED.active() === o) ED.canvas.discardActiveObject(); ED.canvas.requestRenderAll(); ED.commit(); ED.emit('objects'); ED.emit('selection'); };
  ED.setVisible = (o, v) => { o.visible = v; if (!v && ED.active() === o) ED.canvas.discardActiveObject(); ED.canvas.requestRenderAll(); ED.commit(); ED.emit('objects'); };
  ED.align = (how) => {
    const a = ED.active(); if (!a) return; const W = ED.section().width; const H = ED.section().height; const b = a.getBoundingRect(true, true); let dx = 0; let dy = 0;
    if (how === 'left') dx = -b.left; if (how === 'center') dx = W / 2 - (b.left + b.width / 2); if (how === 'right') dx = W - (b.left + b.width);
    if (how === 'top') dy = -b.top; if (how === 'middle') dy = H / 2 - (b.top + b.height / 2); if (how === 'bottom') dy = H - (b.top + b.height);
    a.set({ left: a.left + dx, top: a.top + dy }); a.setCoords(); ED.canvas.requestRenderAll(); ED.commit(); ED.emit('selection');
  };
  ED.nudge = (dx, dy) => { const a = ED.active(); if (!a || a.locked) return; a.set({ left: a.left + dx, top: a.top + dy }); a.setCoords(); ED.canvas.requestRenderAll(); ED.commitSoon(); ED.emit('selection'); };
  ED.selectAll = () => { const objs = ED.canvas.getObjects().filter((o) => o.selectable && o.visible && !o.locked); if (!objs.length) return; ED.canvas.discardActiveObject(); ED.canvas.setActiveObject(new fabric.ActiveSelection(objs, { canvas: ED.canvas })); ED.canvas.requestRenderAll(); };

  // ------------------------------------------------------------------ colours
  ED.rememberColor = (c) => { if (!c || typeof c !== 'string') return; ED.lastColor = c; ED.recent = [c, ...ED.recent.filter((x) => x !== c)].slice(0, 12); };
  ED.setFill = (v, { commit = true } = {}) => { ED.activeList().forEach((o) => { if (o.type === 'group' && !o.fsKind) o.getObjects().forEach((c) => c.set('fill', v)); else o.set('fill', v); o.dirty = true; }); ED.rememberColor(typeof v === 'string' ? v : null); ED.canvas.requestRenderAll(); if (commit) ED.commit(); };
  ED.collectColors = () => {
    const found = new Map(); const norm = (c) => { if (typeof c !== 'string' || !c || c === 'transparent' || /rgba\(0, ?0, ?0, ?0\)/.test(c)) return null; return new fabric.Color(c).toHex().toLowerCase().replace(/^/, '#'); };
    const visit = (o) => { ['fill', 'stroke'].forEach((p) => { const n = norm(o[p]); if (n) found.set(n, (found.get(n) || 0) + 1); }); if (o.getObjects) o.getObjects().forEach(visit); };
    ED.canvas.getObjects().forEach(visit); return [...found.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  };
  /** Replace an exact colour on every object in every section. */
  ED.replaceColorEverywhere = async (from, to) => {
    ED.storeActive(); let n = 0; const f = from.toLowerCase();
    const hex = (c) => { try { return '#' + new fabric.Color(c).toHex().toLowerCase(); } catch { return null; } };
    const walk = (list) => (list || []).forEach((o) => { ['fill', 'stroke'].forEach((p) => { if (typeof o[p] === 'string' && hex(o[p]) === f) { o[p] = to; n++; } }); if (o.objects) walk(o.objects); });
    for (const s of Object.values(ED.data.sections)) walk(s.canvas.objects);
    const key = ED.activeKey; ED.activeKey = null; await ED.loadSection(key); ED.commit(); return n;
  };

  // ------------------------------------------------------------------ section transfer (mirror / copy)
  const mapObject = (o, src, dst, mirror, W) => {
    const sr = Math.min(dst.w / src.w, dst.h / src.h);
    const c = o.getCenterPoint(); let nx = dst.x + (c.x - src.x) * (dst.w / src.w); const ny = dst.y + (c.y - src.y) * (dst.h / src.h);
    if (mirror) nx = dst.x + dst.w - (nx - dst.x);
    const isText = /text/i.test(o.type);
    o.set({ scaleX: o.scaleX * sr, scaleY: o.scaleY * sr });
    if (mirror) { if (!isText) o.set({ flipX: !o.flipX }); o.set({ angle: -(o.angle || 0) }); }
    o.setPositionByOrigin(new fabric.Point(nx, ny), 'center', 'center'); o.setCoords();
  };
  /** Copy (optionally mirrored) the active section's objects into another section. Returns object count. */
  ED.copyToSection = async (targetKey, { mirror = false, replace = true } = {}) => {
    ED.storeActive(); const srcKey = ED.activeKey; const src = ED.bbox(srcKey); const dst = ED.bbox(targetKey); const t = ED.data.sections[targetKey];
    const objs = ED.data.sections[srcKey].canvas.objects; if (!objs.length) return 0;
    const tmp = new fabric.StaticCanvas(null, { width: t.width, height: t.height });
    await ED.preloadFontsIn(objs);
    await new Promise((res) => tmp.loadFromJSON({ objects: JSON.parse(JSON.stringify(objs)) }, res));
    tmp.getObjects().forEach((o) => mapObject(o, src, dst, mirror, t.width));
    const out = tmp.toJSON(PROPS).objects; t.canvas.objects = replace ? out : [...t.canvas.objects, ...out]; tmp.dispose();
    ED.histories[targetKey] = null; ED.markDirty(); return out.length;
  };

  ED.mapObject = mapObject;
})();
