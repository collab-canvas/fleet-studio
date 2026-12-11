/* Live previews: 2D composites for every section + optional 3D when a licensed model is registered */
(function () {
  const esc = FS.esc; const $ = (s, r = document) => r.querySelector(s);
  const imgCache = new Map();
  const loadHtmlImage = (url) => { if (!imgCache.has(url)) imgCache.set(url, new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = url; })); return imgCache.get(url); };

  /** Render ONLY the artwork (transparent) of a section at scale s. Used for preview and export. */
  ED.renderArtwork = async (key, scale = 1) => {
    const s = ED.data.sections[key]; if (key === ED.activeKey) ED.storeActive();
    const tmp = new fabric.StaticCanvas(null, { width: Math.round(s.width * scale), height: Math.round(s.height * scale) });
    await ED.preloadFontsIn(s.canvas.objects);
    await new Promise((res) => tmp.loadFromJSON({ version: s.canvas.version, objects: JSON.parse(JSON.stringify(s.canvas.objects)) }, res));
    tmp.setZoom(scale); tmp.setDimensions({ width: Math.round(s.width * scale), height: Math.round(s.height * scale) }); tmp.renderAll();
    return tmp;   // caller disposes
  };

  /** Template guide + artwork composite for previews. */
  ED.renderComposite = async (key, targetWidth = 520) => {
    const s = ED.data.sections[key]; const scale = Math.min(1, targetWidth / s.width);
    const out = document.createElement('canvas'); out.width = Math.round(s.width * scale); out.height = Math.round(s.height * scale);
    const ctx = out.getContext('2d'); ctx.fillStyle = '#e9edf2'; ctx.fillRect(0, 0, out.width, out.height);
    try { ctx.globalAlpha = 0.9; ctx.drawImage(await loadHtmlImage(`/api/template-versions/${s.versionId}/image`), 0, 0, out.width, out.height); ctx.globalAlpha = 1; } catch { /* template missing */ }
    const art = await ED.renderArtwork(key, scale); ctx.drawImage(art.lowerCanvasEl, 0, 0); art.dispose();
    return out;
  };

  let timer = null; let renderToken = 0;
  ED.schedulePreview = () => { if (ED.rightTab() !== 'preview') return; clearTimeout(timer); timer = setTimeout(ED.renderPreviewTab, 700); };
  ED.on('history', ED.schedulePreview); ED.on('section', ED.schedulePreview);

  ED.renderPreviewTab = async () => {
    const body = $('#right-body'); const token = ++renderToken;
    if (ED.rightTab() !== 'preview') return;
    const hasModel = !!(ED.vehicle && ED.vehicle.modelKey);
    if (!body.querySelector('.preview-pane')) body.innerHTML = `<div class="preview-pane"><div class="row gap-s" style="margin-bottom:10px"><button class="btn sm active" data-pv="2d">2D views</button><button class="btn sm" data-pv="3d">3D view</button></div><div id="pv-body"></div></div>`;
    body.querySelectorAll('[data-pv]').forEach((b) => b.onclick = () => { body.querySelectorAll('[data-pv]').forEach((x) => x.classList.toggle('active', x === b)); ED.pvMode = b.dataset.pv; ED.renderPreviewTab(); });
    const pv = $('#pv-body', body);
    if (ED.pvMode === '3d') return render3d(pv, hasModel);
    ED.storeActive();
    const order = ['left', 'right', 'front', 'back', 'top', 'bottom', 'other']; const seen = new Set(); const keys = [];
    for (const r of order) { const k = ED.data.sectionOrder.find((x) => ED.data.sections[x].role === r); if (k) { keys.push(k); seen.add(k); } }
    ED.data.sectionOrder.forEach((k) => { if (!seen.has(k)) keys.push(k); });
    const frag = document.createDocumentFragment();
    for (const k of keys.slice(0, 14)) {
      const c = await ED.renderComposite(k, 520); if (token !== renderToken) return;
      const wrap = document.createElement('div'); wrap.className = 'preview-tile'; wrap.innerHTML = `<small>${esc(ED.data.sections[k].label)}</small>`; c.style.cursor = 'pointer'; wrap.appendChild(c); wrap.onclick = () => ED.switchSection(k); frag.appendChild(wrap);
    }
    pv.innerHTML = ''; pv.appendChild(frag);
  };

  // ------------------------------------------------------------------ 3D (real vehicle models only)
  const loadScript = (src) => new Promise((res, rej) => { if (document.querySelector(`script[src="${src}"]`)) return res(); const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); });
  const THREE_BASE = 'https://cdn.jsdelivr.net/npm/three@0.128.0';
  let three = null;
  const css = (v, d) => (getComputedStyle(document.documentElement).getPropertyValue(v).trim() || d);
  const bg3d = () => css('--stage-b', '#0c121f');
  document.addEventListener('fs-theme', () => { if (three && three.scene) three.scene.background = new window.THREE.Color(bg3d()); });
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const ROLE_WORDS = { left: ['left', 'driver', 'lhs'], right: ['right', 'passenger', 'rhs'], front: ['front', 'hoodfront', 'grille'], back: ['back', 'rear', 'trunk'], top: ['top', 'roof', 'hood'], bottom: ['bottom', 'under'] };

  /** Match GLB material names to template sections: explicit registry map first, then by section key, then by role word. */
  function mapMaterials(entry, names) {
    const map = {}; const used = new Set();
    for (const [sec, mat] of Object.entries(entry.materials || {})) if (ED.data.sections[sec] && names.includes(mat)) { map[sec] = mat; used.add(mat); }
    for (const key of ED.data.sectionOrder) {
      if (map[key]) continue; const s = ED.data.sections[key]; const k = norm(key); const l = norm(s.label);
      const hit = names.find((n) => !used.has(n) && (norm(n) === k || norm(n) === l)) || names.find((n) => !used.has(n) && k.length > 3 && norm(n).includes(k));
      if (hit) { map[key] = hit; used.add(hit); }
    }
    for (const key of ED.data.sectionOrder) {
      if (map[key]) continue; const role = ED.data.sections[key].role; const words = ROLE_WORDS[role]; if (!words) continue;
      const hit = names.find((n) => !used.has(n) && words.some((w) => norm(n).includes(w)));
      if (hit) { map[key] = hit; used.add(hit); }
    }
    return map;
  }

  async function render3d(pv, hasModel) {
    if (!hasModel) {
      pv.innerHTML = `<div class="alert info small"><b>No 3D model for this vehicle yet.</b><br>FleetStudio only shows 3D on real vehicle models and never substitutes a generic car. A model appears automatically when a <code>.glb</code> sits in the vehicle's Drive folder (picked up on the next sync), or an admin can upload one under <b>Admin > Vehicles</b>. The 2D views show your design on the actual template sections.</div>`;
      return;
    }
    pv.innerHTML = '<div class="three-host" id="three-host"></div><div class="row gap-s wrap-r small" style="margin-top:8px"><button class="btn sm" id="t-spin">Auto-rotate</button><button class="btn sm" id="t-reset">Reset view</button><span class="dim">Drag to rotate · scroll to zoom · right-drag to pan</span></div><div id="t-note" class="small dim" style="margin-top:6px"></div>';
    try {
      await loadScript(`${THREE_BASE}/build/three.min.js`);
      await loadScript(`${THREE_BASE}/examples/js/loaders/GLTFLoader.js`);
      await loadScript(`${THREE_BASE}/examples/js/controls/OrbitControls.js`);
      const reg = (await (await fetch('/api/models/registry')).json()).models || {}; const entry = reg[ED.vehicle.modelKey];
      if (!entry) throw new Error(`No model file found for "${ED.vehicle.modelKey}"`);
      const host = $('#three-host'); const THREE = window.THREE;
      if (three) { cancelAnimationFrame(three.raf); three.renderer.dispose(); three = null; }
      const scene = new THREE.Scene(); scene.background = new THREE.Color(bg3d());
      const cam = new THREE.PerspectiveCamera(38, host.clientWidth / host.clientHeight, 0.05, 500);
      const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.setSize(host.clientWidth, host.clientHeight);
      renderer.outputEncoding = THREE.sRGBEncoding; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; host.appendChild(renderer.domElement);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x3a4458, 0.9));
      const key = new THREE.DirectionalLight(0xffffff, 1.0); key.position.set(6, 9, 5); scene.add(key);
      const fill = new THREE.DirectionalLight(0xffffff, 0.45); fill.position.set(-7, 3, -4); scene.add(fill);
      const controls = new THREE.OrbitControls(cam, renderer.domElement); controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.495;
      const gltf = await new Promise((res, rej) => new THREE.GLTFLoader().load(entry.glb, res, undefined, () => rej(new Error('The model file could not be loaded (is it a valid .glb?)')))); scene.add(gltf.scene);
      const box = new THREE.Box3().setFromObject(gltf.scene); const size = box.getSize(new THREE.Vector3()); const ctr = box.getCenter(new THREE.Vector3()); const diag = size.length();
      const ground = new THREE.Mesh(new THREE.CircleGeometry(diag * 0.9, 64), new THREE.MeshBasicMaterial({ color: new THREE.Color(css('--panel3', '#252e3f')), transparent: true, opacity: 0.55 })); ground.rotation.x = -Math.PI / 2; ground.position.set(ctr.x, box.min.y - 0.002, ctr.z); scene.add(ground);
      const home = () => { controls.target.copy(ctr); cam.position.copy(ctr).add(new THREE.Vector3(diag * 0.62, diag * 0.28, diag * 0.74)); controls.update(); }; home();
      const targets = {}; gltf.scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((mat) => { targets[mat.name] = targets[mat.name] || []; targets[mat.name].push(mat); }); });
      const map = mapMaterials(entry, Object.keys(targets));
      three = { renderer, scene, cam, controls, targets, map, textures: {} };
      $('#t-spin').onclick = (e) => { controls.autoRotate = !controls.autoRotate; e.currentTarget.classList.toggle('active', controls.autoRotate); };
      $('#t-reset').onclick = home;
      const loop = () => { three.raf = requestAnimationFrame(loop); controls.update(); renderer.render(scene, cam); }; loop();
      const mapped = Object.keys(map).length;
      $('#t-note').textContent = mapped ? `${mapped} of ${ED.data.sectionOrder.length} template sections are mapped onto the model.` : `Model loaded, but none of its materials (${Object.keys(targets).join(', ') || 'none'}) match your template sections by name, so your design cannot be wrapped on it yet. An admin can add a materials map in data/models/${ED.vehicle.modelKey}.json.`;
      await update3dTextures();
    } catch (e) { pv.innerHTML = `<div class="alert err small">3D preview could not start: ${esc(e.message)}</div>`; }
  }
  /** Each mapped template section is composited (template guide + artwork) and wrapped onto its material with the model's own UVs. */
  async function update3dTextures() {
    if (!three) return; ED.storeActive();
    for (const [secKey, matName] of Object.entries(three.map)) {
      if (!ED.data.sections[secKey] || !three.targets[matName]) continue;
      const c = await ED.renderComposite(secKey, 1024); const old = three.textures[secKey];
      const tex = new window.THREE.CanvasTexture(c); tex.flipY = false; tex.encoding = window.THREE.sRGBEncoding; tex.anisotropy = 8;
      three.targets[matName].forEach((mat) => { mat.map = tex; mat.needsUpdate = true; }); three.textures[secKey] = tex; if (old) old.dispose();
    }
  }

  ED.on('history', () => { if (three && ED.rightTab() === 'preview' && ED.pvMode === '3d') { clearTimeout(ED._t3); ED._t3 = setTimeout(update3dTextures, 900); } });
})();
