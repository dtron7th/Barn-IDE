/* Barn IDE — the Settings editor tab (search, table of contents, live controls). */
const SettingsUI = (() => {
  let host, query = '', hooks = {}, uidN = 0;
  const T = s => Settings.title(s.id);

  function controlHTML(s) {
    const v = Settings.get(s.id), id = 'set_' + s.id.replace(/\W/g, '_') + '_' + (++uidN);
    if (s.type === 'boolean') return `<label class="set-chk"><input type="checkbox" id="${id}" data-set="${s.id}" ${v ? 'checked' : ''}><span>${esc(s.desc)}</span></label>`;
    let c = '';
    if (s.type === 'enum') c = `<select id="${id}" data-set="${s.id}">${s.enum.map(o => `<option value="${esc(o)}" ${o === String(v) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    else if (s.type === 'number') c = `<input id="${id}" data-set="${s.id}" type="number" inputmode="decimal" value="${esc(v)}" ${s.min != null ? `min="${s.min}"` : ''} ${s.max != null ? `max="${s.max}"` : ''} step="any">`;
    else if (s.type === 'secret') c = `<div class="set-row"><input id="${id}" data-set="${s.id}" type="password" value="${esc(v)}" placeholder="Not set" autocomplete="off" spellcheck="false" autocapitalize="off">
        <button class="btn" data-reveal="${id}" title="Show or hide"><i class="codicon codicon-eye"></i></button>${s.action ? `<button class="btn" data-action="${s.action}">Test</button>` : ''}</div>`;
    else if (s.type === 'array') c = `<div class="set-list" data-list="${s.id}">${(v || []).map((x, i) => `<div class="set-item"><span>${esc(x)}</span><button data-rm="${i}" title="Remove item"><i class="codicon codicon-close"></i></button></div>`).join('')}
        <div class="set-row"><input placeholder="${s.item === 'number' ? 'Add a number, e.g. 80' : 'Add a pattern, e.g. **/dist'}" data-add="${s.id}" ${s.item === 'number' ? 'type="number"' : ''} autocomplete="off" spellcheck="false" autocapitalize="off"><button class="btn primary" data-addbtn="${s.id}">Add Item</button></div></div>`;
    else c = `<input id="${id}" data-set="${s.id}" type="text" value="${esc(v)}" spellcheck="false" autocomplete="off" autocapitalize="off">`;
    const ed = s.type === 'enum' && s.enumDesc ? `<div class="set-enumdesc">${esc(s.enumDesc[s.enum.indexOf(String(v))] || '')}</div>` : '';
    return `<div class="set-desc">${esc(s.desc)}</div>${c}${ed}<div class="set-err" hidden></div>`;
  }

  function itemHTML(s) {
    const t = T(s), mod = Settings.modified(s.id);
    return `<div class="set${mod ? ' mod' : ''}" data-id="${s.id}">
      <div class="set-title"><span><b>${esc(t.group ? t.group + ': ' : '')}</b>${esc(t.name)}</span>${mod && s.type !== 'secret' ? '<span class="set-badge">Modified</span>' : ''}
        <button class="set-gear" data-gear="${s.id}" title="More actions"><i class="codicon codicon-gear"></i></button></div>
      ${controlHTML(s)}</div>`;
  }

  function matches(s) {
    if (!query) return true;
    let q = query.toLowerCase().trim();
    if (q.startsWith('@modified')) { if (!Settings.modified(s.id)) return false; q = q.slice(9).trim(); }
    if (q.startsWith('@id:')) return q.slice(4).split(/[\s,]+/).some(x => x && s.id.toLowerCase().includes(x));
    if (!q) return true;
    const t = T(s), hay = (s.id + ' ' + t.group + ' ' + t.name + ' ' + s.desc + ' ' + s.cat + ' ' + (s.sub || '') + ' ' + (s.enum || []).join(' ')).toLowerCase();
    return q.split(/\s+/).every(w => hay.includes(w));
  }

  function render(keepScroll) {
    if (!host) return;
    const list = $('.set-body', host), top = keepScroll ? list.scrollTop : 0;
    const shown = Settings.all.filter(matches);
    const groups = [];
    if (!query) groups.push(['Commonly Used', '', Settings.common.map(id => Settings.by[id])]);
    for (const c of Settings.cats) {
      const inCat = shown.filter(s => s.cat === c);
      if (!inCat.length) continue;
      const subs = [...new Set(inCat.map(s => s.sub))];
      subs.forEach((sub, i) => groups.push([c, sub, inCat.filter(s => s.sub === sub), i === 0]));
    }
    list.innerHTML = groups.map(([c, sub, items, first]) => `${c === 'Commonly Used' || first ? `<h2 class="set-h" data-cat="${esc(c)}">${esc(c)}</h2>` : ''}${sub ? `<h3 class="set-h3">${esc(sub)}</h3>` : ''}${items.map(itemHTML).join('')}`).join('')
      || `<p class="muted" style="padding:20px">No settings found.</p>`;
    $('.set-count', host).textContent = query ? `${shown.length} Setting${shown.length === 1 ? '' : 's'} Found` : '';
    const cats = ['Commonly Used', ...Settings.cats].filter(c => c === 'Commonly Used' ? !query : shown.some(s => s.cat === c));
    $('.set-toc', host).innerHTML = cats.map(c => `<button data-toc="${esc(c)}">${esc(c)}</button>`).join('');
    list.scrollTop = top;
    syncToc();
  }

  function syncToc() {
    const list = $('.set-body', host);
    let cur = null;
    for (const h of $$('.set-h', list)) { if (h.offsetTop - list.offsetTop <= list.scrollTop + 30) cur = h.dataset.cat; }
    $$('.set-toc button', host).forEach(b => b.classList.toggle('on', b.dataset.toc === (cur || 'Commonly Used')));
  }

  function showErr(el, msg) {
    const box = el.closest('.set')?.querySelector('.set-err');
    if (box) { box.hidden = !msg; box.textContent = msg || ''; }
    el.classList.toggle('bad', !!msg);
  }

  function commit(el) {
    const id = el.dataset.set, s = Settings.by[id];
    const v = s.type === 'boolean' ? el.checked : el.value;
    const r = Settings.set(id, v);
    showErr(el, r.err);
    if (!r.err) refreshItem(id);
  }
  function refreshItem(id) {
    for (const box of $$(`.set[data-id="${CSS.escape(id)}"]`, host)) {
      const tmp = document.createElement('div');
      tmp.innerHTML = itemHTML(Settings.by[id]);
      box.className = tmp.firstElementChild.className;
      $('.set-title', box).outerHTML = $('.set-title', tmp).outerHTML;
      const en = $('.set-enumdesc', box), en2 = $('.set-enumdesc', tmp);
      if (en && en2) en.textContent = en2.textContent;
      if (Settings.by[id].type === 'array') {
        const had = box.contains(document.activeElement);
        $('.set-list', box).outerHTML = $('.set-list', tmp).outerHTML;
        if (had) $(`[data-add="${CSS.escape(id)}"]`, box)?.focus();
      }
      const el = $('[data-set]', box), s = Settings.by[id];
      if (el && el !== document.activeElement && s.type !== 'array') { if (s.type === 'boolean') el.checked = !!Settings.get(id); else el.value = Settings.get(id); }
    }
  }
  function gear(btn, id) {
    const s = Settings.by[id];
    IDE.menu(btn, [
      { label: 'Reset Setting', disabled: !Settings.modified(id), run: () => { Settings.reset(id); render(true); } },
      '-',
      { label: 'Copy Setting ID', run: () => copy(id) },
      s.type !== 'secret' && { label: 'Copy Setting as JSON', run: () => copy(JSON.stringify({ [id]: Settings.get(id) }, null, 2).slice(2, -2)) }
    ].filter(Boolean));
  }
  const copy = t => navigator.clipboard?.writeText(t).then(() => IDE.toast('Copied'), () => IDE.toast(t));

  function mount(el, h = {}) {
    hooks = h;
    host = el;
    host.innerHTML = `<div class="set-top">
        <div class="set-search"><i class="codicon codicon-search"></i><input class="set-q" placeholder="Search settings" spellcheck="false" autocomplete="off" autocapitalize="off" value="${esc(query)}">
          <span class="set-count"></span><button class="set-filter" title="Filters" data-filter="1"><i class="codicon codicon-filter"></i></button>
          <button class="set-clear" title="Clear search" data-clear="1"><i class="codicon codicon-clear-all"></i></button></div>
        <div class="set-tabs"><span class="on">User</span><span class="muted">Applies to every project on this device</span>
          <button class="set-json" data-json="1" title="Open Settings (JSON)"><i class="codicon codicon-json"></i> Open settings.json</button></div>
      </div>
      <div class="set-main"><nav class="set-toc"></nav><div class="set-body" tabindex="-1"></div></div>`;
    const q = $('.set-q', host), body = $('.set-body', host);
    let t;
    q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { query = q.value; render(); }, 120); });
    body.addEventListener('scroll', syncToc, { passive: true });
    host.addEventListener('change', e => {
      const el = e.target;
      if (el.dataset.set && el.type !== 'text' && el.type !== 'password' && el.type !== 'number') commit(el);
    });
    host.addEventListener('input', e => {
      const el = e.target;
      if (!el.dataset.set) return;
      if (el.type === 'number') { clearTimeout(el._t); el._t = setTimeout(() => commit(el), 350); }
      if (el.type === 'text' || el.type === 'password') { clearTimeout(el._t); el._t = setTimeout(() => commit(el), 500); }
    });
    host.addEventListener('keydown', e => {
      const el = e.target;
      if (e.key === 'Enter' && el.dataset.set) { e.preventDefault(); clearTimeout(el._t); commit(el); }
      if (e.key === 'Enter' && el.dataset.add) { e.preventDefault(); addItem(el.dataset.add, el.closest('.set')); }
      if (e.key === 'Escape' && el === q && q.value) { q.value = ''; query = ''; render(); }
    });
    host.addEventListener('focusout', e => { const el = e.target; if (el.dataset?.set && /text|password|number/.test(el.type)) { clearTimeout(el._t); commit(el); } });
    host.addEventListener('click', e => {
      const g = e.target.closest('[data-gear]'); if (g) return gear(g, g.dataset.gear);
      const toc = e.target.closest('[data-toc]');
      if (toc) { const h = $(`.set-h[data-cat="${CSS.escape(toc.dataset.toc)}"]`, body); if (h) body.scrollTop = h.offsetTop - body.offsetTop - 4; return; }
      if (e.target.closest('[data-json]')) return hooks.openJson?.();
      if (e.target.closest('[data-clear]')) { q.value = ''; query = ''; render(); return; }
      if (e.target.closest('[data-filter]')) return IDE.menu(e.target.closest('[data-filter]'), [
        { label: 'Modified', run: () => { q.value = '@modified '; query = q.value; render(); q.focus(); } },
        ...Settings.cats.map(c => ({ label: c, run: () => { q.value = ''; query = ''; render(); setTimeout(() => $(`[data-toc="${CSS.escape(c)}"]`, host)?.click(), 0); } }))]);
      const rv = e.target.closest('[data-reveal]');
      if (rv) { const inp = document.getElementById(rv.dataset.reveal); inp.type = inp.type === 'password' ? 'text' : 'password'; return; }
      const act = e.target.closest('[data-action]');
      if (act) { const inp = act.closest('.set').querySelector('[data-set]'); clearTimeout(inp._t); commit(inp); return hooks[act.dataset.action]?.(); }
      const rm = e.target.closest('[data-rm]');
      if (rm) { const id = rm.closest('[data-list]').dataset.list; const arr = [...Settings.get(id)]; arr.splice(+rm.dataset.rm, 1); Settings.set(id, arr); refreshItem(id); return; }
      const ab = e.target.closest('[data-addbtn]'); if (ab) addItem(ab.dataset.addbtn, ab.closest('.set'));
    });
    render();
    if (!Settings.coarse()) q.focus();
  }
  function addItem(id, box) {
    const inp = $(`[data-add="${CSS.escape(id)}"]`, box || host), v = inp.value.trim();
    if (!v) return;
    const arr = [...Settings.get(id), Settings.by[id].item === 'number' ? Number(v) : v];
    Settings.set(id, arr);
    refreshItem(id);
  }

  /* Update controls when settings change elsewhere (settings.json, commands, zoom) */
  function sync(ids) {
    if (!host || !host.isConnected) return;
    for (const id of ids) if (Settings.by[id]) refreshItem(id);
  }

  function search(q) { query = q || ''; if (host) { $('.set-q', host).value = query; render(); } }

  return { mount, render, sync, search, get mounted() { return !!host && host.isConnected; } };
})();
