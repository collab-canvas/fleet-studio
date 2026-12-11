(async function () {
  const esc = FS.esc; await FS.boot('home');
  const app = document.getElementById('app'); let h = { featured: [], recent: [], vehicleCategories: [], stats: {} };
  try { h = await FS.api('/api/home'); } catch (e) { console.error(e); }
  // ---- Landing mosaic: a wall of livery PATTERN tiles (stripes, chevrons, checks...). None of these are vehicles;
  // real template previews from the library are mixed in when vehicles have been imported.
  const PAL = [['#16324f', '#f4c430', '#ffffff'], ['#f2f4f8', '#1d4ed8', '#e11d48'], ['#0f172a', '#22d3ee', '#a78bfa'], ['#fef3c7', '#b45309', '#1f2937'], ['#14532d', '#bbf7d0', '#facc15'], ['#7f1d1d', '#fecaca', '#ffffff'], ['#e0e7ff', '#4338ca', '#0f172a'], ['#111827', '#f97316', '#fde68a'], ['#f1f5f9', '#0f766e', '#0f172a'], ['#3b0764', '#f0abfc', '#ffffff'], ['#ecfeff', '#0891b2', '#164e63'], ['#1c1917', '#fafaf9', '#ef4444']];
  const art = (i, h) => {
    const [a, b, c] = PAL[i % PAL.length]; const W = 240; let g = '';
    switch (i % 8) {
      case 0: g = `<path d="M-20 ${h * .7} L${W + 20} ${h * .3} V${h * .46} L-20 ${h * .86}Z" fill="${b}"/><path d="M-20 ${h * .9} L${W + 20} ${h * .5} V${h * .58} L-20 ${h * .98}Z" fill="${c}"/>`; break;
      case 1: g = Array.from({ length: 6 }, (_, n) => `<path d="M-10 ${n * h / 5 - 10} L${W / 2} ${n * h / 5 + h / 7} L${W + 10} ${n * h / 5 - 10}" fill="none" stroke="${n % 2 ? b : c}" stroke-width="${Math.round(h / 13)}"/>`).join(''); break;
      case 2: { const s = 24; g = Array.from({ length: 20 }, (_, n) => { const r = Math.floor(n / 10), k = n % 10; return (r + k) % 2 ? `<rect x="${k * s}" y="${h * .42 + r * s}" width="${s}" height="${s}" fill="${b}"/>` : `<rect x="${k * s}" y="${h * .42 + r * s}" width="${s}" height="${s}" fill="${c}"/>`; }).join(''); break; }
      case 3: g = `<circle cx="${W / 2}" cy="${h / 2}" r="${Math.min(W, h) * .34}" fill="${b}"/><circle cx="${W / 2}" cy="${h / 2}" r="${Math.min(W, h) * .26}" fill="none" stroke="${c}" stroke-width="6"/><text x="${W / 2}" y="${h / 2 + 14}" text-anchor="middle" font-family="Manrope,sans-serif" font-weight="800" font-size="42" fill="${c}">${10 + (i * 7) % 90}</text>`; break;
      case 4: g = `<path d="M0 ${h * .55} Q${W * .25} ${h * .38} ${W * .5} ${h * .55} T${W} ${h * .55} V${h} H0Z" fill="${b}"/><path d="M0 ${h * .75} Q${W * .25} ${h * .6} ${W * .5} ${h * .75} T${W} ${h * .75} V${h} H0Z" fill="${c}" opacity=".9"/>`; break;
      case 5: g = Array.from({ length: 40 }, (_, n) => `<circle cx="${20 + (n % 8) * 28}" cy="${20 + Math.floor(n / 8) * Math.max(28, h / 6)}" r="7" fill="${n % 3 ? b : c}"/>`).join(''); break;
      case 6: g = `<rect x="${W * .3}" y="0" width="${W * .12}" height="${h}" fill="${b}"/><rect x="${W * .5}" y="0" width="${W * .06}" height="${h}" fill="${c}"/><rect x="${W * .6}" y="0" width="${W * .12}" height="${h}" fill="${b}"/>`; break;
      default: g = `<polygon points="0,0 ${W},0 0,${h}" fill="${b}"/><polygon points="${W},${h} ${W},${h * .35} ${W * .35},${h}" fill="${c}"/>`;
    }
    return `<svg viewBox="0 0 ${W} ${h}" preserveAspectRatio="xMidYMid slice" width="100%" height="100%"><rect width="${W}" height="${h}" fill="${a}"/>${g}</svg>`;
  };
  let previews = []; try { previews = ((await FS.api('/api/vehicles')).vehicles || []).filter((v) => v.previewUrl).slice(0, 6); } catch { /* no vehicles yet */ }
  const HEIGHTS = [[250, 330, 210, 300, 260], [190, 290, 340, 230, 280], [320, 220, 280, 260, 200], [240, 340, 200, 310, 250], [300, 210, 330, 240, 290], [220, 300, 250, 340, 210], [280, 240, 310, 200, 320]];
  const OFFSET = [10, 90, 40, 130, 20, 100, 60]; let n = 0; let pv = 0;
  const cols = HEIGHTS.map((hs, c) => `<div class="mcol" style="margin-top:-${OFFSET[c]}px">${hs.map((h) => {
    const i = n++; const real = previews.length && (i % 6 === 4) ? previews[pv++ % previews.length] : null;
    return `<div class="mtile" style="height:${h}px">${real ? `<img src="${esc(real.previewUrl)}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:contain;background:#e9edf2">` : art(i * 5 + c, h)}</div>`;
  }).join('')}</div>`).join('');

  const me = FS.state.me; const user = me && me.user; const prov = (me && me.providers) || {};
  const dIcon = '<svg width="22" height="22" viewBox="0 0 24 24" fill="#5865F2"><path d="M20.3 4.4A18 18 0 0 0 15.9 3l-.2.4a16 16 0 0 1 3.9 1.9 14 14 0 0 0-11.9 0A16 16 0 0 1 11.6 3.4L11.4 3a18 18 0 0 0-4.4 1.4C4.2 8.5 3.4 12.5 3.8 16.5a18 18 0 0 0 5.4 2.7l1.1-1.8c-.6-.2-1.2-.5-1.7-.9l.4-.3a12.8 12.8 0 0 0 10.8 0l.4.3c-.5.4-1.1.7-1.7.9l1.1 1.8a18 18 0 0 0 5.4-2.7c.5-4.7-.8-8.7-3.4-12.1ZM9.5 14c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Zm5 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Z"/></svg>';
  const rIcon = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M5.2 2 2 18.8 18.8 22 22 5.2 5.2 2Zm8.7 11.9-3.8-.7.7-3.8 3.8.7-.7 3.8Z"/></svg>';
  const pbtn = (p, label, icon) => prov[p] ? `<a class="provider-btn" href="/auth/${p}/login">${icon}<span class="grow center">Continue with ${label}</span></a>` : `<div class="provider-btn disabled" aria-disabled="true" title="Not set up on this server">${icon}<span class="grow center">Continue with ${label}</span></div>`;
  const card = user && !user.isGuest
    ? `<h2>Welcome back</h2><p class="muted">${esc(user.displayName || user.username || '')}, pick up where you left off.</p><div class="stack" style="margin-top:16px"><a class="btn primary lg pill" href="/projects">Open my projects</a><a class="btn lg pill" href="/vehicles">Start a new design</a></div>`
    : `<h2>Welcome to FleetStudio</h2><p class="muted">Join free to design, save and share liveries.</p><div class="stack" style="margin-top:16px">${pbtn('discord', 'Discord', dIcon)}${pbtn('roblox', 'Roblox', rIcon)}<div class="center small dim">OR</div><button class="btn primary lg pill" id="start">Start designing as a guest</button></div><p class="small" style="margin:16px 0 4px">Already have an account? <a href="/signin"><u>Log in</u></a></p><p class="small dim" style="margin:0">100% free: no subscriptions, no paywalls, unlimited exports. Independent community project, not affiliated with Roblox or Police Roleplay Community.</p>`;
  const hero = `<section class="mosaic"><div class="mcols" aria-hidden="true">${cols}</div><div class="mover"><div class="mhead"><h1>Design<br>your fleet.</h1><p>The free livery studio for Emergency Response: Liberty County. Real template sections, live previews, one-click PNG export.</p></div><div class="authcard">${card}</div></div></section>`;
  const sec = (t, link, body, empty) => `<section class="block"><div class="section-title"><h2>${t}</h2>${link || ''}</div>${body || `<div class="empty">${empty}</div>`}</section>`;
  app.innerHTML = `${hero}<div class="wrap">
    ${sec('Featured liveries', '<a href="/community">View community</a>', h.featured.length ? `<div class="grid">${h.featured.map(FS.designTile).join('')}</div>` : '', 'No community designs have been published yet. Be the first - design something and publish it from the editor.')}
    ${sec('Recently published', '', h.recent.length ? `<div class="grid">${h.recent.map(FS.designTile).join('')}</div>` : '', 'Nothing published yet.')}

    <section class="block"><div class="section-title"><h2>Supported vehicle categories</h2><a href="/vehicles">Browse all</a></div>${h.vehicleCategories.length ? `<div class="chips">${h.vehicleCategories.map((c) => `<a class="chip" href="/vehicles?category=${encodeURIComponent(c.category)}" style="text-decoration:none">${esc(c.category)} <span class="dim">${c.count}</span></a>`).join('')}</div>` : '<div class="alert info">No vehicles have been imported yet. An administrator can connect the livery library from <b>Admin, Template sync</b> (see SETUP.md).</div>'}</section>

    <section class="block"><h2>How FleetStudio works</h2><div class="steps">
      <div class="card"><h3>Choose a vehicle</h3><p class="muted small">Every vehicle loads with its own template sections - Left, Right, Front, Back, Top and any extras it has.</p></div>
      <div class="card"><h3>Design visually</h3><p class="muted small">Stripes, text, shapes, logos and images on layers. Start from a preset, describe a livery in words, or upload finished artwork.</p></div>
      <div class="card"><h3>See it live</h3><p class="muted small">Previews update as you edit. 3D appears for vehicles that have a licensed model installed.</p></div>
      <div class="card"><h3>Export &amp; use</h3><p class="muted small">Download a ZIP of transparent PNGs at the exact template size and filenames, then upload them as Roblox decals.</p></div></div></section>

    <section class="block"><h2>Everything is included</h2><div class="grid">
      ${[['Real template sections', 'Per-vehicle sections and exact dimensions - never one stretched image.'], ['Auto-formatting', 'Fit logos and finished artwork onto the right sections, with mirroring and safe margins.'], ['Fully editable', 'Layers, groups, snapping, undo/redo, gradients, custom fonts, SVG.'], ['Presets &amp; community', 'Editable presets for police, fire, EMS and more. Remix any published design.'], ['Free, no limits', 'No Pro plan, no locked features, no export caps.'], ['Auto-updating templates', 'New and changed official templates are synced every six hours; old project versions are preserved.']].map(([t, d]) => `<div class="card"><h3>${t}</h3><p class="muted small" style="margin:0">${d}</p></div>`).join('')}</div></section>

    <section class="block"><div class="card row between wrap-r"><div><h3>Documentation &amp; support</h3><p class="muted small" style="margin:0">Getting started, editor tutorial, template guide, export to Roblox, sign-in help and FAQ.</p></div><div class="row"><a class="btn" href="/help">Help centre</a><a class="btn" href="/help/contact">Contact</a></div></div></section>
  </div>`;
  const st = document.getElementById('start'); if (st) st.onclick = async () => { try { await FS.api('/api/auth/guest', { method: 'POST' }); location.href = '/vehicles'; } catch (e) { FS.toast(e.message, 'err'); } };
})();
