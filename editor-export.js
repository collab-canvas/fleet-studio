/* Export: per-section transparent PNGs at exact template size + ZIP */
(function () {
  const esc = FS.esc; const $ = (s, r = document) => r.querySelector(s);

  const dataUrlToBlob = (u) => { const [h, b] = u.split(','); const bin = atob(b); const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i); return new Blob([arr], { type: 'image/png' }); };
  const download = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };

  /** Full-size transparent PNG of a section's artwork (no template guides). */
  ED.renderPng = async (key) => { const t = await ED.renderArtwork(key, 1); const url = t.toDataURL({ format: 'png', multiplier: 1 }); t.dispose(); return url; };

  ED.exportDialog = async () => {
    ED.storeActive();
    const rows = ED.data.sectionOrder.map((k) => ({ key: k, ...ED.data.sections[k], count: ED.objectCount(k) }));
    const anyArt = rows.some((r) => r.count);
    const m = FS.modal(`<h2>Export livery</h2>
      <p class="muted small">Each section is rendered as a separate transparent PNG at the template's exact size and original filename. Only your artwork is exported - not the template guide lines.</p>
      ${anyArt ? '' : '<div class="alert warn small">This project has no artwork yet. Exported files would be blank transparent images.</div>'}
      <div id="ex-list" style="margin:12px 0">${rows.map((r) => `<div class="list-item" style="cursor:default"><input type="checkbox" class="ex-sec" value="${esc(r.key)}" ${r.count ? 'checked' : ''}><div class="sq" data-ex-prev="${esc(r.key)}" style="width:90px;height:56px"></div><div class="grow"><b class="small">${esc(r.filename)}</b><div class="small dim">${r.width}×${r.height}px · ${r.count} object${r.count === 1 ? '' : 's'}${r.count ? '' : ' · blank'}</div></div><button class="btn sm" data-ex-one="${esc(r.key)}">PNG</button></div>`).join('')}</div>
      <label class="small" style="display:block;margin-bottom:12px"><input type="checkbox" id="ex-blank"> Also include blank sections in the ZIP</label>
      <div class="row" style="justify-content:space-between"><button class="btn ghost" data-x="no">Close</button><button class="btn primary" id="ex-zip">Download ZIP</button></div>
      <details style="margin-top:18px" ${anyArt ? '' : 'open'}><summary style="cursor:pointer;font-weight:600">How to use these in ER:LC</summary><div class="small muted" style="margin-top:8px">
        <ol><li>Unzip the download. Keep the filenames - they match the template slot each file belongs to.</li><li>Upload each PNG to Roblox as a <b>Decal</b> from the Creator Hub (Creator Dashboard > Creations > Decals).</li><li>Wait for Roblox to approve each decal, then copy its <b>asset ID</b> (the number in the decal's URL).</li><li>In your ER:LC <b>private server</b>, open the custom livery editor for the vehicle and paste each asset ID into the slot that matches the filename (Left, Right, Front, Back, Top…).</li></ol>
        <p><b>FleetStudio cannot upload decals to Roblox for you.</b> No official integration exists, so uploading and pasting IDs are manual steps. Custom liveries work in private servers following the official PRC rules - see the <a href="/help/export" target="_blank">export guide</a>.</p></div></details>`);
    // lightweight previews
    m.el.querySelectorAll('[data-ex-prev]').forEach(async (el) => { try { const c = await ED.renderComposite(el.dataset.exPrev, 200); c.style.cssText = 'width:100%;height:100%;object-fit:contain'; el.appendChild(c); } catch { /* ignore */ } });
    m.el.addEventListener('click', async (e) => {
      if (e.target.closest('[data-x="no"]')) return m.close();
      const one = e.target.closest('[data-ex-one]');
      if (one) { try { one.disabled = true; const url = await ED.renderPng(one.dataset.exOne); download(dataUrlToBlob(url), ED.data.sections[one.dataset.exOne].filename.replace(/[^\w .()-]/g, '_')); } catch (er) { FS.toast(er.message, 'err'); } one.disabled = false; return; }
      if (e.target.closest('#ex-zip')) {
        const btn = $('#ex-zip', m.el); const keys = [...m.el.querySelectorAll('.ex-sec:checked')].map((i) => i.value);
        const blank = $('#ex-blank', m.el).checked; const all = blank ? ED.data.sectionOrder : keys;
        const list = blank ? [...new Set([...keys, ...ED.data.sectionOrder.filter((k) => !ED.objectCount(k))])] : keys;
        if (!list.length) return FS.toast('Choose at least one section', 'err');
        btn.disabled = true; btn.textContent = 'Rendering…';
        try {
          await ED.save(); const sections = [];
          for (const k of ED.data.sectionOrder.filter((x) => list.includes(x))) sections.push({ key: k, png: await ED.renderPng(k) });
          btn.textContent = 'Packaging…';
          const r = await FS.api('/api/export/package', { method: 'POST', json: { projectId: ED.pid, sections }, raw: true });
          if (!r.ok) { let msg = 'Export failed'; try { msg = (await r.json()).error || msg; } catch { /* ignore */ } throw new Error(msg); }
          const name = ((r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/) || [])[1] || 'livery.zip';
          download(await r.blob(), name); FS.toast(`Exported ${sections.length} PNG${sections.length === 1 ? '' : 's'} in ${name}`, 'ok');
        } catch (er) { FS.toast(er.message, 'err'); }
        btn.disabled = false; btn.textContent = 'Download ZIP';
      }
    });
  };
})();
