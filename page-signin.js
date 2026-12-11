(async function () {
  const esc = FS.esc; await FS.boot('');
  const me = FS.state.me; const app = document.getElementById('app');
  if (me.user && !me.user.isGuest) { location.replace('/projects'); return; }
  const dIcon = '<svg width="22" height="22" viewBox="0 0 24 24" fill="#5865F2"><path d="M20.3 4.4A18 18 0 0 0 15.9 3l-.2.4a16 16 0 0 1 3.9 1.9 14 14 0 0 0-11.9 0A16 16 0 0 1 11.6 3.4L11.4 3a18 18 0 0 0-4.4 1.4C4.2 8.5 3.4 12.5 3.8 16.5a18 18 0 0 0 5.4 2.7l1.1-1.800c-.6-.2-1.200-.5-1.700-.9l.4-.3a12.800 12.800 0 0 0 10.800 0l.4.3c-.5.4-1.100.7-1.700.9l1.100 1.800a18 18 0 0 0 5.400-2.700c.5-4.700-.8-8.700-3.400-12.100ZM9.500 14c-1 0-1.800-.9-1.800-2s.8-2 1.800-2 1.800.9 1.800 2-.8 2-1.800 2Zm5 0c-1 0-1.800-.9-1.800-2s.8-2 1.800-2 1.800.9 1.800 2-.8 2-1.800 2Z"/></svg>';
  const rIcon = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M5.2 2 2 18.800 18.800 22 22 5.200 5.200 2Zm8.700 11.900-3.800-.7.700-3.800 3.800.7-.7 3.800Z" transform="rotate(0)"/></svg>';
  const btn = (p, label, icon) => me.providers[p] ? `<a class="provider-btn" href="/auth/${p}/login">${icon}<span>Continue with ${label}</span></a>` : `<div class="provider-btn disabled" title="Not configured on this server" aria-disabled="true">${icon}<span>Continue with ${label}</span><span class="badge warn" style="margin-left:auto">Not set up</span></div>`;
  const anyOn = me.providers.discord || me.providers.roblox;
  app.innerHTML = `<div class="wrap"><div class="card auth-card"><h2 class="center">Sign in to FleetStudio</h2><p class="muted center small">Save projects across devices, publish to the community and keep your presets.</p>
    <div class="stack" style="margin-top:18px">${btn('discord', 'Discord', dIcon)}${btn('roblox', 'Roblox', rIcon)}<div class="center small dim">or</div><button class="provider-btn" id="guest"><span class="pb-ic">${FS.icon('user', 20)}</span><span>Continue as Guest</span></button></div>
    ${anyOn ? '' : '<div class="alert warn small" style="margin-top:16px">Discord and Roblox sign-in need the server administrator to add OAuth credentials (see the README). Guest access works without them.</div>'}
    <p class="small dim center" style="margin-top:16px">Guests can design and export without an account. Projects made as a guest can be moved into your account when you sign in. Linking Discord and Roblox to one account is done in Account settings - accounts are never merged automatically by matching names.</p></div></div>`;
  document.getElementById('guest').onclick = async () => { try { await FS.api('/api/auth/guest', { method: 'POST' }); location.href = new URLSearchParams(location.search).get('next') || '/vehicles'; } catch (e) { FS.toast(e.message, 'err'); } };
})();
