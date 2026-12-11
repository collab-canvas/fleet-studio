/* FleetStudio themes. Loaded synchronously in <head> so there is no flash of the wrong theme.
 * Each theme is a set of CSS variables defined in app.css under :root[data-theme="<id>"]. */
(function () {
  var KEY = 'fs-theme';
  var root = document.documentElement;
  // id, label, light?, [page background, panel, accent] (used for the swatches in the picker)
  var THEMES = [
    { id: 'dark', label: 'Midnight', light: false, sw: ['#0b1020', '#131a2b', '#2dd4bf'] },
    { id: 'light', label: 'Daylight', light: true, sw: ['#f3f5f9', '#ffffff', '#0d9488'] },
    { id: 'ocean', label: 'Ocean', light: false, sw: ['#08141f', '#0f2233', '#38bdf8'] },
    { id: 'violet', label: 'Violet', light: false, sw: ['#100c1f', '#1a1530', '#a78bfa'] },
    { id: 'ember', label: 'Ember', light: false, sw: ['#17100c', '#231913', '#fb923c'] },
    { id: 'forest', label: 'Forest', light: false, sw: ['#0a140f', '#111f17', '#4ade80'] },
    { id: 'rose', label: 'Rose', light: false, sw: ['#180c12', '#251320', '#fb7185'] },
    { id: 'amoled', label: 'AMOLED', light: false, sw: ['#000000', '#0b0b0d', '#22d3ee'] },
    { id: 'sunrise', label: 'Sunrise', light: true, sw: ['#faf5ee', '#fffdf9', '#c2410c'] },
    { id: 'sky', label: 'Sky', light: true, sw: ['#eef4fb', '#ffffff', '#2563eb'] }
  ];
  var byId = {}; THEMES.forEach(function (t) { byId[t.id] = t; });
  function stored() { try { var v = localStorage.getItem(KEY); return byId[v] ? v : null; } catch (e) { return null; } }
  function system() { return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; }
  function apply(id) {
    var t = byId[id] || byId.dark;
    root.setAttribute('data-theme', t.id);
    root.style.colorScheme = t.light ? 'light' : 'dark';
    var m = document.querySelector('meta[name="theme-color"]');
    if (!m) { m = document.createElement('meta'); m.name = 'theme-color'; document.head.appendChild(m); }
    m.content = t.sw[0];
  }
  var theme = stored() || system();
  apply(theme);
  window.FSTheme = {
    list: THEMES,
    get: function () { return root.getAttribute('data-theme') || theme; },
    info: function (id) { return byId[id || this.get()] || byId.dark; },
    set: function (id) {
      if (!byId[id]) return;
      try { localStorage.setItem(KEY, id); } catch (e) { /* storage unavailable */ }
      apply(id);
      document.dispatchEvent(new CustomEvent('fs-theme', { detail: id }));
    },
    /** quick flip between the default dark and light themes */
    toggle: function () { this.set(this.info().light ? 'dark' : 'light'); }
  };
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: light)');
    var onChange = function (e) { if (!stored()) { var id = e.matches ? 'light' : 'dark'; apply(id); document.dispatchEvent(new CustomEvent('fs-theme', { detail: id })); } };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
  }
})();
