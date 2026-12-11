/* FleetStudio shared client library */
(function () {
  const FS = (window.FS = {});
  FS.state = { me: null, csrf: null };

  // Images that fail to load: try the optional data-fallback URL once, then mark the frame so CSS can show a label.
  // (Delegated capture listener because the CSP forbids inline onerror handlers.)
  document.addEventListener('error', (e) => {
    const img = e.target; if (!img || img.tagName !== 'IMG') return;
    const fb = img.getAttribute('data-fallback');
    if (fb && img.getAttribute('src') !== fb) { img.setAttribute('src', fb); return; }
    img.classList.add('img-failed'); const f = img.closest('.thumb, .sq, .lib-item'); if (f) f.classList.add('img-failed-frame');
  }, true);
  document.addEventListener('load', (e) => { const img = e.target; if (img && img.tagName === 'IMG') { img.classList.add('img-ready'); const f = img.closest('.thumb'); if (f) f.classList.add('loaded'); } }, true);

  FS.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  FS.$ = (sel, root = document) => root.querySelector(sel);
  FS.$$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  FS.fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return ''; } };
  FS.fmtTime = (iso) => { try { return new Date(iso).toLocaleString(); } catch { return ''; } };
  FS.fmtBytes = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : n + ' B');

  FS.toast = (msg, kind = '') => {
    let box = document.querySelector('.toast-box');
    if (!box) { box = document.createElement('div'); box.className = 'toast-box'; document.body.appendChild(box); }
    const t = document.createElement('div'); t.className = `toast ${kind}`; t.textContent = msg; box.appendChild(t);
    setTimeout(() => t.remove(), kind === 'err' ? 6000 : 3200);
  };

  FS.api = async (url, opts = {}) => {
    const o = { method: opts.method || 'GET', headers: { ...(opts.headers || {}) }, credentials: 'same-origin' };
    if (FS.state.csrf) o.headers['X-CSRF-Token'] = FS.state.csrf;
    if (opts.json !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.json); }
    else if (opts.body !== undefined) o.body = opts.body;
    const r = await fetch(url, o);
    if (opts.raw) return r;
    let data = null; try { data = await r.json(); } catch { /* not json */ }
    if (!r.ok) { const e = new Error((data && data.error) || `Request failed (${r.status})`); e.status = r.status; e.data = data; throw e; }
    return data;
  };

  FS.loadMe = async () => {
    const d = await FS.api('/api/me');
    FS.state.me = d; FS.state.csrf = d.csrf || null;
    return d;
  };
  /** Make sure there is some session (guest if nothing else). Required before using the editor. */
  FS.ensureSession = async () => {
    let d = await FS.loadMe();
    if (!d.user) { await FS.api('/api/auth/guest', { method: 'POST' }); d = await FS.loadMe(); }
    return d;
  };
  FS.perm = (p) => !!(FS.state.me && FS.state.me.permissions && FS.state.me.permissions.includes(p));

  let logoN = 0;
  /** FleetStudio mark. Each call gets a unique gradient id so several inline copies on one page never clash. */
  const logoSvg = () => { const id = 'fsg' + (++logoN); return `<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:var(--teal-hi)"/><stop offset="1" style="stop-color:var(--teal2)"/></linearGradient></defs><path d="M32 5 55.5 18.5V45.5L32 59 8.5 45.5V18.5Z" fill="url(#${id})" stroke="url(#${id})" stroke-width="6" stroke-linejoin="round"/><g transform="translate(4.5 0) skewX(-8)"><path d="M22 19H43V25.5H29V29.5H39.5V35.5H29V46H22Z" style="fill:var(--teal-ink)"/></g><path d="M35 40H46.5L44.6 45.5H33.1Z" fill="#fff"/></svg>`; };
  const LOGO = logoSvg();
  FS.LOGO = LOGO;


  // ---- themes: a picker that offers every theme in theme.js
  const swatchDots = (id) => FSTheme.info(id).sw.map((c) => `<i style="background:${c}"></i>`).join('');
  FS.themeSwitch = (cls = '') => `<button type="button" class="theme-switch ${cls}" aria-haspopup="true" aria-label="Change theme" title="Change theme"></button>`;
  const paintSwitch = (b) => { const id = FSTheme.get(); b.innerHTML = `<span class="dots">${FSTheme.info(id).sw.slice(1).map((c) => `<i style="background:${c}"></i>`).join('')}</span><span class="tname">${FS.esc(FSTheme.info(id).label)}</span>`; };
  FS.openThemeMenu = (anchor) => {
    const old = document.querySelector('.theme-menu'); if (old) { old.remove(); return; }
    const m = document.createElement('div'); m.className = 'theme-menu'; m.setAttribute('role', 'menu');
    const draw = () => { m.innerHTML = `<h4>Theme</h4><div class="opts">${FSTheme.list.map((t) => `<button type="button" class="theme-opt ${t.id === FSTheme.get() ? 'on' : ''}" data-t="${t.id}"><span class="sw3">${swatchDots(t.id)}</span>${FS.esc(t.label)}</button>`).join('')}</div>`; };
    draw(); document.body.appendChild(m);
    const r = anchor.getBoundingClientRect(); const w = 272; const h = m.offsetHeight;
    let left = Math.min(Math.max(8, r.left), innerWidth - w - 8); let top = r.top - h - 8; if (top < 8) top = Math.min(r.bottom + 8, innerHeight - h - 8);
    m.style.left = left + 'px'; m.style.top = top + 'px';
    m.addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) { FSTheme.set(b.dataset.t); draw(); } });
    const close = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !m.contains(e.target) && !anchor.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); } };
    setTimeout(() => { document.addEventListener('mousedown', close); document.addEventListener('keydown', close); });
  };
  FS.wireThemeSwitch = (root = document) => {
    FS.$$('.theme-switch', root).forEach((b) => { paintSwitch(b); b.addEventListener('click', () => FS.openThemeMenu(b)); });
  };
  document.addEventListener('fs-theme', () => FS.$$('.theme-switch').forEach(paintSwitch));

  const ICON = {
    home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5 10v10h14V10"/>',
    car: '<path d="M5 16V11l2-5h10l2 5v5"/><path d="M3 16h18v3H3z"/><circle cx="7.5" cy="16" r="1"/><circle cx="16.5" cy="16" r="1"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
    users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.4 2.7-6 6-6s6 2.6 6 6"/><path d="M16 5a3.2 3.2 0 0 1 0 6M18 14.4c1.8.8 3 2.7 3 5.6"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.8-.9 1.4"/><path d="M12 17h.01"/>',
    shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.1 8 7.5 9.5 4.4-1.5 7.5-4.9 7.5-9.5V6Z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    login: '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4"/><path d="M14 8l4 4-4 4M18 12H9"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  };
  // Line icons used in place of emoji and symbol characters. FS.icon(name, size, filled)
  const GLYPH = {
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.5 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 4.4-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-1.9"/>',
    user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c0-4 3.4-6.5 7.5-6.5s7.5 2.5 7.5 6.5"/>',
    heart: '<path d="M12 20s-7.5-4.6-9.2-9.5A4.9 4.9 0 0 1 12 6.6a4.9 4.9 0 0 1 9.2 3.9C19.5 15.4 12 20 12 20Z"/>',
    star: '<path d="m12 3.5 2.7 5.5 6 .9-4.4 4.2 1 6-5.3-2.8-5.3 2.8 1-6L3.3 9.9l6-.9Z"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
    alignLeft: '<path d="M4 3v18"/><rect x="7" y="6" width="12" height="4" rx="1"/><rect x="7" y="14" width="8" height="4" rx="1"/>',
    alignCenter: '<path d="M12 3v18"/><rect x="5" y="6" width="14" height="4" rx="1"/><rect x="7" y="14" width="10" height="4" rx="1"/>',
    alignRight: '<path d="M20 3v18"/><rect x="5" y="6" width="12" height="4" rx="1"/><rect x="9" y="14" width="8" height="4" rx="1"/>',
    alignTop: '<path d="M3 4h18"/><rect x="6" y="7" width="4" height="12" rx="1"/><rect x="14" y="7" width="4" height="8" rx="1"/>',
    alignMiddle: '<path d="M3 12h18"/><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="7" width="4" height="10" rx="1"/>',
    alignBottom: '<path d="M3 20h18"/><rect x="6" y="5" width="4" height="12" rx="1"/><rect x="14" y="9" width="4" height="8" rx="1"/>',
    flipH: '<path d="M12 3v18" stroke-dasharray="2 3"/><path d="M8 7 3 12l5 5Z"/><path d="m16 7 5 5-5 5Z"/>',
    flipV: '<path d="M3 12h18" stroke-dasharray="2 3"/><path d="M7 8 12 3l5 5Z"/><path d="m7 16 5 5 5-5Z"/>',
    fork: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M6 7v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7M12 12v5"/>',
    textLeft: '<path d="M4 6h16M4 10h10M4 14h16M4 18h10"/>',
    textCenter: '<path d="M4 6h16M7 10h10M4 14h16M7 18h10"/>',
    textRight: '<path d="M4 6h16M10 10h10M4 14h16M10 18h10"/>',
    warn: '<path d="M12 3 2.5 20h19Z"/><path d="M12 10v4M12 17h.01"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.5-3.5L4 9"/><path d="M4 4v5h5"/><path d="M4 13a8 8 0 0 0 14.5 3.5L20 15"/><path d="M20 20v-5h-5"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-8 8"/>',
  };
  FS.registerIcons = (o) => Object.assign(GLYPH, o);
  FS.icon = (n, size = 16, filled = false) => `<svg class="ic${filled ? ' filled' : ''}" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false"${filled ? ' fill="currentColor"' : ' fill="none"'} stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${GLYPH[n] || ICON[n] || ''}</svg>`;
  const ico = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;

  /** Sidebar (desktop) + top bar and slide-over (mobile). */
  FS.renderNav = (active) => {
    const me = FS.state.me; const u = me && me.user;
    const link = (href, label, key, icon) => `<a href="${href}" class="${active === key ? 'active' : ''}">${ico(icon)}${label}</a>`;
    let user;
    if (!u) user = `<a class="usercard" href="/signin">${ico('login').replace('<svg', '<svg width="20" height="20" style="stroke:currentColor;fill:none;stroke-width:1.8"')}<span class="who"><b>Sign in</b><span>Save and share designs</span></span></a>`;
    else if (u.isGuest) user = `<a class="usercard" href="/signin"><span class="avatar"></span><span class="who"><b>Guest</b><span>Sign in to keep your work</span></span></a>`;
    else user = `<a class="usercard" href="/account" title="Account">${u.avatar ? `<img class="avatar" src="${FS.esc(u.avatar)}" alt="" referrerpolicy="no-referrer">` : '<span class="avatar"></span>'}<span class="who"><b>${FS.esc(u.displayName || u.username || 'Account')}</b><span>Account &amp; settings</span></span></a>`;
    const admin = FS.perm('admin.overview') || FS.perm('community.moderate') ? `<div class="group">Manage</div>${link('/admin', 'Admin', 'admin', 'shield')}` : '';
    const side = document.createElement('aside'); side.className = 'side';
    side.innerHTML = `<a class="logo" href="/">${logoSvg()}FleetStudio</a><a class="btn primary new" href="/vehicles">${ico('plus').replace('<svg', '<svg width="18" height="18" style="stroke:currentColor;fill:none;stroke-width:2.2;stroke-linecap:round"')}New design</a><nav><div class="group">Create</div>${link('/', 'Home', 'home', 'home')}${link('/vehicles', 'Vehicles', 'vehicles', 'car')}${link('/presets', 'Presets', 'presets', 'layers')}${link('/projects', 'My Projects', 'projects', 'folder')}<div class="group">Explore</div>${link('/community', 'Community', 'community', 'users')}${link('/help', 'Help', 'help', 'help')}${admin}</nav><div class="foot"><span class="free-pill" title="No subscriptions, no paywalls, no limits on exports">100% free</span>${FS.themeSwitch()}${user}</div>`;
    const top = document.createElement('header'); top.className = 'topbar';
    top.innerHTML = `<button class="btn icon ghost" aria-label="Menu" aria-expanded="false">${ico('menu').replace('<svg', '<svg width="22" height="22" style="stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round"')}</button><a class="logo" href="/">${logoSvg()}FleetStudio</a><span class="grow"></span>${FS.themeSwitch('icon-only sm')}`;
    const scrim = document.createElement('div'); scrim.className = 'side-scrim';
    document.body.prepend(scrim); document.body.prepend(side); document.body.prepend(top);
    FS.wireThemeSwitch(side); FS.wireThemeSwitch(top);
    const burger = top.querySelector('button');
    const setOpen = (o) => { document.body.classList.toggle('side-open', o); burger.setAttribute('aria-expanded', String(o)); };
    burger.addEventListener('click', () => setOpen(!document.body.classList.contains('side-open')));
    scrim.addEventListener('click', () => setOpen(false));
    side.querySelectorAll('nav a').forEach((a) => a.addEventListener('click', () => setOpen(false)));
  };

  /** Landing-page top bar (home page only): logo, search, links, sign-in. Every other page uses the sidebar. */
  FS.renderLandingNav = () => {
    const me = FS.state.me; const u = me && me.user; document.body.classList.add('landing');
    const right = !u || u.isGuest
      ? `<a class="btn pill primary" href="/signin">Log in</a><a class="btn pill" href="/signin">Sign up</a>`
      : `<a class="btn pill" href="/projects">My projects</a><a href="/account" title="Account">${u.avatar ? `<img class="avatar" src="${FS.esc(u.avatar)}" alt="" referrerpolicy="no-referrer">` : '<span class="avatar"></span>'}</a>`;
    const el = document.createElement('header'); el.className = 'lnav';
    el.innerHTML = `<a class="logo" href="/">${logoSvg()}FleetStudio</a><a class="lk" href="/vehicles">Explore</a><form class="lsearch" action="/vehicles" role="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" name="q" placeholder="Search vehicles, e.g. Sheriff, Fire, Police" aria-label="Search vehicles"></form><nav class="lk-group"><a class="lk" href="/presets">Presets</a><a class="lk" href="/community">Community</a><a class="lk" href="/help">Help</a></nav>${FS.themeSwitch('sm icon-only')}<div class="row gap-s">${right}</div>`;
    document.body.prepend(el); FS.wireThemeSwitch(el);
  };

  FS.renderFooter = () => {
    const f = document.createElement('footer'); f.className = 'site';
    f.innerHTML = `<div class="wrap"><div class="cols"><div style="max-width:380px"><div class="logo" style="margin-bottom:8px">${logoSvg()}FleetStudio</div><div>Your fleet. Your design.</div><p class="small dim" style="margin-top:10px">FleetStudio is an independent community project. It is not affiliated with, endorsed by or sponsored by Roblox or Police Roleplay Community. ER:LC vehicle models and official templates belong to their owners.</p></div><div><b>Product</b><br><a href="/vehicles">Vehicles</a><br><a href="/presets">Presets</a><br><a href="/community">Community</a></div><div><b>Help</b><br><a href="/help">Help centre</a><br><a href="/help/getting-started">Getting started</a><br><a href="/help/export">Export &amp; upload</a><br><a href="/help/contact">Contact</a></div></div></div>`;
    document.body.appendChild(f);
  };

  FS.modal = (html, { onMount } = {}) => {
    const back = document.createElement('div'); back.className = 'modal-back';
    back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
    const close = () => back.remove();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
    document.body.appendChild(back);
    if (onMount) onMount(back.firstElementChild, close);
    return { el: back.firstElementChild, close };
  };
  FS.confirm = (message, okLabel = 'Confirm', danger = false) => new Promise((resolve) => {
    const m = FS.modal(`<h2>${FS.esc(message)}</h2><div class="row" style="justify-content:flex-end;margin-top:18px"><button class="btn" data-x="no">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-x="yes">${FS.esc(okLabel)}</button></div>`);
    m.el.addEventListener('click', (e) => { const b = e.target.closest('[data-x]'); if (!b) return; m.close(); resolve(b.dataset.x === 'yes'); });
  });
  FS.prompt = (title, value = '', placeholder = '') => new Promise((resolve) => {
    const m = FS.modal(`<h2>${FS.esc(title)}</h2><input type="text" id="pm-in" maxlength="80" placeholder="${FS.esc(placeholder)}" value="${FS.esc(value)}"><div class="row" style="justify-content:flex-end;margin-top:18px"><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">OK</button></div>`);
    const input = m.el.querySelector('#pm-in'); input.focus(); input.select();
    const done = (v) => { m.close(); resolve(v); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(input.value.trim() || null); });
    m.el.addEventListener('click', (e) => { const b = e.target.closest('[data-x]'); if (b) done(b.dataset.x === 'yes' ? input.value.trim() || null : null); });
  });

  FS.designTile = (d) => `<a class="tile" href="/design/${FS.esc(d.id)}"><div class="thumb">${d.thumbnailUrl ? `<img loading="lazy" src="${FS.esc(d.thumbnailUrl)}" alt="">` : '<span>No preview</span>'}</div><div class="meta"><b>${FS.esc(d.title)}</b><span class="small muted">by ${FS.esc(d.author.displayName || d.author.username || 'designer')}${d.vehicle ? ' · ' + FS.esc(d.vehicle.name) : ''}</span><div class="row small dim" style="margin-top:6px"><span class="stat">${FS.icon('heart', 13)} ${d.likeCount}</span><span class="stat">${FS.icon('fork', 13)} ${d.remixCount}</span><span class="badge">${FS.esc(d.category)}</span></div></div></a>`;

  FS.boot = async (active, { needSession = false } = {}) => {
    try { needSession ? await FS.ensureSession() : await FS.loadMe(); } catch (e) { console.error(e); }
    active === 'home' ? FS.renderLandingNav() : FS.renderNav(active); FS.renderFooter();
  };

  /** Creating a project from anywhere (vehicle library, home, presets). Returns project id. */
  FS.startProject = async (vehicleSlug, name) => {
    await FS.ensureSession();
    const d = await FS.api('/api/projects', { method: 'POST', json: { vehicleSlug, name } });
    return d.project.id;
  };
})();
