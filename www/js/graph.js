/* Barn IDE — Code Graph window (Unreal Blueprint-style).
   Opens the current file as blocks connected by execution wires. Editing the graph edits the code:
   every change is a text splice on the file, then the file is parsed again (graph-parse.js).
   Shift+A (or right-click / long-press on empty space) opens the Add Block menu (graph-lib.js).
   The Barn Agent panel moves into the right side of the window while the graph is open. */
const Graph = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const G = (id, d) => { try { return (typeof Settings !== 'undefined' ? Settings.get(id) : d) ?? d; } catch { return d; } };
  const ICON = { function: 'symbol-method', class: 'symbol-class', branch: 'git-merge', loop: 'sync', try: 'shield', return: 'debug-step-out', import: 'package', var: 'symbol-variable',
    call: 'debug-step-over', element: 'code', text: 'symbol-text', rule: 'symbol-color', at: 'symbol-namespace', prop: 'symbol-property', block: 'symbol-structure', stmt: 'symbol-misc' };
  const BODY = { function: 'Body', class: 'Members', branch: 'True', loop: 'Loop Body', try: 'Try', element: 'Children', rule: 'Properties', at: 'Rules', block: 'Body', call: 'Callback', var: 'Value', import: 'Body', stmt: 'Body', return: 'Body' };
  const PINC = { function: '#e06c75', class: '#b48ead', branch: '#d19a66', loop: '#d19a66', var: '#98c379', call: '#61afef', return: '#c678dd', import: '#e5c07b', element: '#56b6c2', rule: '#56b6c2', at: '#56b6c2', prop: '#98c379', text: '#abb2bf', try: '#d19a66', block: '#abb2bf', stmt: '#abb2bf' };

  let el = null, path = '', lang = '', src = '', nodes = [], flat = [], byKey = new Map(), st = null;
  let view = { x: 60, y: 60, s: 1 }, sel = new Set(), undo = [], redo = [], timer = null, lastPtr = { x: 200, y: 200 }, menuEl = null, agentHome = null, busy = false;

  /* ---------- saved layout per file ---------- */
  const skey = () => `barn.graph.${IDE.project?.id || 'p'}:${path}`;
  function loadState() { try { st = JSON.parse(localStorage.getItem(skey())) || {}; } catch { st = {}; } st.pos = st.pos || {}; st.col = st.col || {}; if (st.view) view = st.view; }
  function saveState() { try { st.view = view; localStorage.setItem(skey(), JSON.stringify(st)); } catch {} }

  /* ---------- parse + keys ---------- */
  function reparse() {
    nodes = GraphParse.parse(src, lang);
    flat = GraphParse.flat(nodes);
    byKey = new Map();
    const walk = (list, pk) => {
      const seen = {};
      for (const n of list) {
        const sig = n.kind + ':' + src.slice(n.s, Math.min(n.he, n.s + 60)).split('\n')[0].trim();
        seen[sig] = (seen[sig] || 0) + 1;
        n.key = pk + '/' + sig + '#' + seen[sig];
        byKey.set(n.key, n);
        if (n.body) walk(n.body, n.key);
      }
    };
    walk(nodes, '');
    if (flat.length > 400 && !st.autoCol) { st.autoCol = 1; flat.forEach(n => { if (n.body && n.depth >= 1) st.col[n.key] = 1; }); }
    for (const k of [...sel]) if (!byKey.has(k)) sel.delete(k);
  }
  const collapsed = n => !!st.col[n.key];
  const visible = () => { const out = []; const go = l => l.forEach(n => { out.push(n); if (n.body && !collapsed(n)) go(n.body); }); go(nodes); return out; };

  /* ---------- drawing ---------- */
  function nodeHTML(n) {
    const own = src.slice(n.s, n.body ? n.he : n.e);
    const code = G('graph.showCode', true) && (n.kind === 'stmt' || n.kind === 'block' || (!n.pins.length && n.kind !== 'element')) ? own.split('\n').slice(0, 6).join('\n') : '';
    const kids = n.body ? n.body.length : 0;
    return `<div class="gn-h gk-${n.kind}"><i class="codicon codicon-${ICON[n.kind] || 'symbol-misc'}"></i><span class="gn-t">${esc(n.title)}</span>
        ${n.body ? `<button class="gn-col" data-col title="${collapsed(n) ? 'Expand' : 'Collapse'}"><i class="codicon codicon-chevron-${collapsed(n) ? 'right' : 'down'}"></i>${collapsed(n) && kids ? kids : ''}</button>` : ''}</div>
      ${n.note ? `<div class="gn-note">${esc(n.note)}</div>` : ''}
      <div class="gn-rows">
        <div class="gn-row"><span class="pin ex" data-pin="in"></span><span class="grow"></span>${n.kind === 'loop' ? '<span class="lbl">Completed</span>' : ''}<span class="pin ex out" data-pin="next" title="Then (next block)"></span></div>
        ${n.body ? `<div class="gn-row"><span class="grow"></span><span class="lbl">${BODY[n.kind] || 'Body'}</span><span class="pin ex out body" data-pin="body" title="${BODY[n.kind] || 'Body'} (blocks inside)"></span></div>` : ''}
        ${n.pins.map(p => `<div class="gn-row"><span class="pin d" style="--pc:${PINC[n.kind] || '#abb2bf'}"></span>${p.name ? `<span class="lbl">${esc(p.name)}</span>` : ''}${p.val ? `<span class="val">${esc(p.val)}</span>` : ''}</div>`).join('')}
      </div>${code ? `<pre class="gn-code">${esc(code)}</pre>` : ''}`;
  }
  function render() {
    const world = $('.gw-world', el);
    world.querySelectorAll('.gn').forEach(x => x.remove());
    const vis = visible();
    const frag = document.createDocumentFragment();
    for (const n of vis) {
      const d = document.createElement('div');
      d.className = 'gn' + (sel.has(n.key) ? ' sel' : '') + (n.depth === 0 ? ' top' : '');
      d.dataset.k = n.key;
      d.innerHTML = nodeHTML(n);
      frag.appendChild(d);
      n.el = d;
    }
    world.appendChild(frag);
    for (const n of vis) { n.w = n.el.offsetWidth; n.h = n.el.offsetHeight; }
    layout(vis);
    for (const n of vis) {
      n.el.style.transform = `translate(${n.x}px,${n.y}px)`;
      n.pinPos = {};
      n.el.querySelectorAll('[data-pin]').forEach(p => { n.pinPos[p.dataset.pin] = { x: p.offsetLeft + p.offsetWidth / 2 + p.offsetParent.offsetLeft, y: p.offsetTop + p.offsetHeight / 2 + p.offsetParent.offsetTop }; });
    }
    wires();
    applyView();
    $('.gw-empty', el).hidden = !!vis.length;
    $('.gw-count', el).textContent = `${flat.length} block${flat.length === 1 ? '' : 's'}`;
  }
  function layout(vis) {
    const gap = 46, vgap = 40;
    const place = (n, x, y) => { const p = st.pos[n.key]; n.x = p ? p.x : x; n.y = p ? p.y : y; };
    function chain(list, x, y) { // nested blocks run left to right, like an execution chain
      let cx = x, bottom = y, right = x;
      for (const n of list) { const b = one(n, cx, y); cx = b.r + gap; right = b.r; bottom = Math.max(bottom, b.b); }
      return { r: right, b: bottom };
    }
    function one(n, x, y) {
      place(n, x, y);
      let r = n.x + n.w, b = n.y + n.h;
      if (n.body && n.body.length && !collapsed(n)) { const c = chain(n.body, n.x + 36, n.y + n.h + vgap); r = Math.max(r, c.r); b = Math.max(b, c.b); }
      return { r, b };
    }
    let y = 0;
    for (const n of nodes) { const b = one(n, 0, y); y = b.b + 70; }
    void vis;
  }
  function wirePath(a, b, cls) {
    const dx = Math.max(40, Math.abs(b.x - a.x) * .5);
    return `<path class="${cls}" d="M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}"/>`;
  }
  function wires() {
    let h = '';
    const pin = (n, p) => n.pinPos[p] ? { x: n.x + n.pinPos[p].x, y: n.y + n.pinPos[p].y } : null;
    const go = (list, top) => list.forEach((n, i) => {
      if (!n.el) return;
      const nx = list[i + 1];
      if (!top && nx && nx.el) { const a = pin(n, 'next'), b = pin(nx, 'in'); if (a && b) h += wirePath(a, b, 'w-ex'); }
      if (n.body && !collapsed(n) && n.body[0] && n.body[0].el) { const a = pin(n, 'body'), b = pin(n.body[0], 'in'); if (a && b) h += wirePath(a, b, 'w-body'); }
      if (n.body && !collapsed(n)) go(n.body, false);
    });
    go(nodes, true);
    $('.gw-wires', el).innerHTML = h + '<path class="w-temp" d=""/>';
  }
  function applyView() {
    const w = $('.gw-world', el), v = $('.gw-view', el), g = (+G('graph.gridSize', 16) || 16) * view.s;
    w.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.s})`;
    v.style.backgroundSize = `${g * 8}px ${g * 8}px, ${g * 8}px ${g * 8}px, ${g}px ${g}px, ${g}px ${g}px`;
    v.style.backgroundPosition = `${view.x}px ${view.y}px`;
    $('.gw-zoom', el).textContent = Math.round(view.s * 100) + '%';
  }

  /* ---------- coordinates ---------- */
  const uiZ = () => parseFloat(document.documentElement.style.zoom) || 1;
  function local(e) { const r = $('.gw-view', el).getBoundingClientRect(); return { x: (e.clientX - r.left) / uiZ(), y: (e.clientY - r.top) / uiZ() }; }
  const toWorld = p => ({ x: (p.x - view.x) / view.s, y: (p.y - view.y) / view.s });
  function zoomAt(p, f) {
    const s = Math.min(2.5, Math.max(.15, view.s * f)), w = toWorld(p);
    view.s = s; view.x = p.x - w.x * s; view.y = p.y - w.y * s; applyView(); saveState();
  }
  function fit(only) {
    const vis = (only && only.length ? only : visible()).filter(n => n.el);
    const v = $('.gw-view', el);
    if (!vis.length) { view = { x: 60, y: 60, s: 1 }; applyView(); return; }
    const x0 = Math.min(...vis.map(n => n.x)), y0 = Math.min(...vis.map(n => n.y)), x1 = Math.max(...vis.map(n => n.x + n.w)), y1 = Math.max(...vis.map(n => n.y + n.h));
    const W = v.clientWidth, H = v.clientHeight;
    const s = Math.min(1.2, Math.max(.15, Math.min((W - 80) / (x1 - x0 || 1), (H - 80) / (y1 - y0 || 1))));
    view = { s, x: (W - (x1 - x0) * s) / 2 - x0 * s, y: (H - (y1 - y0) * s) / 2 - y0 * s };
    applyView(); saveState();
  }
  const snap = v => G('graph.snapToGrid', true) ? Math.round(v / (+G('graph.gridSize', 16) || 16)) * (+G('graph.gridSize', 16) || 16) : v;

  /* ---------- code edits ---------- */
  const unitStr = () => GraphParse.unit(src, lang);
  const indentOf = n => GraphParse.indentOf(src, n);
  function apply(next, after) {
    if (next === src) return;
    undo.push(src); if (undo.length > 100) undo.shift(); redo = [];
    commit(next, after);
  }
  function commit(next, after) {
    src = next;
    IDE.setText(path, src);
    reparse();
    if (after) after();
    render();
    saveState();
  }
  const fromTabs = (code, ind) => code.replace(/\t/g, unitStr()).split('\n').map((l, i) => i && l ? ind + l : l).join('\n');
  function reindent(code, from, to) { return code.split('\n').map((l, i) => i === 0 ? l : l.startsWith(from) ? to + l.slice(from.length) : l).join('\n'); }
  const ancestorOf = (a, b) => { for (let p = b; p; p = p.parent) if (p === a) return true; return false; };
  /* where new code goes: returns { pos, prefix, suffix, ind } */
  function slot(t) {
    const fam = GraphParse.family(lang);
    if (t.after) { const n = t.after; return { pos: n.e, prefix: '\n' + indentOf(n), suffix: '', ind: indentOf(n) }; }
    if (t.into) {
      const n = t.into, ind = indentOf(n) + unitStr(), kids = n.body || [];
      const first = t.at === 'start' || !kids.length;
      const pos = t.at === 'start' || !kids.length ? n.he : kids[kids.length - 1].e;
      const needClose = fam !== 'indent' && fam !== 'kwend' && !/\n/.test(src.slice(pos, n.te)) && (first ? !kids.length : true);
      return { pos, prefix: '\n' + ind, suffix: needClose ? '\n' + indentOf(n) : '', ind };
    }
    const last = nodes[nodes.length - 1];
    if (!last) return { pos: src.length, prefix: src.length && !src.endsWith('\n') ? '\n' : '', suffix: '', ind: '' };
    return { pos: last.e, prefix: last.body ? '\n\n' : '\n', suffix: '', ind: '' };
  }
  function insert(code, target, at) {
    const sl = slot(target);
    const text = sl.prefix + fromTabs(code, sl.ind) + sl.suffix;
    const start = sl.pos + sl.prefix.length;
    apply(src.slice(0, sl.pos) + text + src.slice(sl.pos), () => {
      const n = flat.find(x => x.s === start) || flat.find(x => x.s >= start);
      if (n) { if (at) st.pos[n.key] = { x: snap(at.x), y: snap(at.y) }; sel = new Set([n.key]); }
    });
  }
  function remove(list) {
    const keep = list.filter(n => !list.some(o => o !== n && ancestorOf(o, n))).sort((a, b) => b.ls - a.ls);
    let s = src;
    for (const n of keep) s = s.slice(0, n.ls) + s.slice(n.e);
    sel.clear();
    apply(s);
  }
  function move(n, target, at) {
    const t = target.after || target.into;
    if (!t || t === n || ancestorOf(n, t)) return IDE.toast('A block can\'t go inside itself', 'err');
    const sl = slot(target);
    const code = reindent(src.slice(n.s, n.e), indentOf(n), sl.ind);
    let pos = sl.pos, s = src.slice(0, n.ls) + src.slice(n.e);
    if (pos >= n.e) pos -= (n.e - n.ls); else if (pos > n.ls) pos = n.ls;
    const start = pos + sl.prefix.length;
    apply(s.slice(0, pos) + sl.prefix + code + sl.suffix + s.slice(pos), () => {
      const m = flat.find(x => x.s === start);
      if (m) { if (at) st.pos[m.key] = { x: snap(at.x), y: snap(at.y) }; else delete st.pos[m.key]; sel = new Set([m.key]); }
    });
  }
  async function edit(n, whole) {
    const own = whole || !n.body ? src.slice(n.s, n.e) : src.slice(n.s, n.he);
    const ind = indentOf(n);
    const shown = own.split('\n').map((l, i) => i && l.startsWith(ind) ? l.slice(ind.length) : l).join('\n');
    const r = await IDE.dialog({
      title: whole || !n.body ? 'Edit block' : 'Edit block header', wide: true,
      text: n.body && !whole ? 'This is the first line of the block. The blocks inside it stay as they are.' : '',
      fields: [{ id: 'code', type: 'area', label: n.title, value: shown, rows: Math.min(18, Math.max(4, shown.split('\n').length + 1)) }],
      buttons: [...(n.body && !whole ? [{ label: 'Edit whole block', value: 'whole' }] : []), { label: 'Cancel', value: 'no' }, { label: 'Save', value: 'ok', primary: true }],
      onOpen: d => { const ta = d.querySelector('textarea'); if (ta) { ta.classList.add('mono'); ta.spellcheck = false; } }
    });
    if (!r) return;
    if (r.btn === 'whole') return edit(n, true);
    if (r.btn !== 'ok') return;
    const code = r.v.code.replace(/\s+$/, '').split('\n').map((l, i) => i && l ? ind + l : l).join('\n');
    const end = whole || !n.body ? n.e : n.he;
    apply(src.slice(0, n.s) + code + src.slice(end), () => { const m = flat.find(x => x.s === n.s); if (m) { if (st.pos[n.key]) st.pos[m.key] = st.pos[n.key]; sel = new Set([m.key]); } });
  }
  function duplicate(list) {
    const n = list[list.length - 1];
    if (!n) return;
    const code = src.slice(n.s, n.e), ind = indentOf(n);
    const start = n.e + 1 + ind.length;
    apply(src.slice(0, n.e) + '\n' + ind + code + src.slice(n.e), () => {
      const m = flat.find(x => x.s === start);
      if (m) { st.pos[m.key] = { x: snap((n.x || 0) + 40), y: snap((n.y || 0) + (n.h || 60) + 30) }; sel = new Set([m.key]); }
    });
  }
  function undoIt(back = true) {
    const from = back ? undo : redo, to = back ? redo : undo;
    if (!from.length) return;
    to.push(src);
    commit(from.pop());
  }

  /* ---------- Add Block menu (Shift+A) ---------- */
  function openMenu(at, target) {
    closeMenu();
    const L = GraphLib.forLang(lang);
    const selN = [...sel].map(k => byKey.get(k)).filter(Boolean);
    const refs = GraphLib.references(nodes, lang);
    const groups = [...(refs.length ? [['References', refs]] : []), ...Object.entries(L.cats)];
    menuEl = document.createElement('div');
    menuEl.className = 'gm';
    menuEl.innerHTML = `<div class="gm-head"><i class="codicon codicon-search"></i><input placeholder="Search blocks…" spellcheck="false" autocomplete="off" autocapitalize="off"></div>
      <div class="gm-ctx">${target ? (target.into ? `Inside <b>${esc(target.into.title)}</b>` : `After <b>${esc(target.after.title)}</b>`) : selN.length ? `Connects to <b>${esc(selN[selN.length - 1].title)}</b>` : L.key === 'html' && flat.some(n => n.tag === 'body') ? 'Inside <b>&lt;body&gt;</b>' : 'At the end of the file'}</div><div class="gm-list"></div>`;
    $('.gw-view', el).appendChild(menuEl);
    const list = $('.gm-list', menuEl), input = $('input', menuEl);
    let items = [], hi = 0;
    function draw() {
      const q = input.value.trim().toLowerCase();
      items = [];
      let h = '';
      for (const [cat, arr] of groups) {
        const hits = arr.filter(([label, code]) => !q || label.toLowerCase().includes(q) || cat.toLowerCase().includes(q) || code.toLowerCase().includes(q));
        if (!hits.length) continue;
        h += `<div class="gm-cat">${esc(cat)}</div>`;
        for (const it of hits) { h += `<button class="gm-it${items.length === hi ? ' hi' : ''}" data-i="${items.length}"><i class="codicon codicon-${it[2] || 'symbol-snippet'}"></i><span>${esc(it[0])}</span><code>${esc(it[1].split('\n')[0].slice(0, 40))}</code></button>`; items.push({ cat, code: it[1] }); }
      }
      list.innerHTML = h || '<p class="gm-none">No blocks match.</p>';
    }
    function pick(i) {
      const it = items[i]; if (!it) return;
      closeMenu();
      let t = target;
      if (!t) {
        const s = selN[selN.length - 1];
        if (s && L.key === 'css' && !L.inside(it.cat)) { let top = s; while (top.parent) top = top.parent; t = { after: top }; } // new rules go beside rules, not inside them
        else if (s) t = L.inside(it.cat) && s.body ? { into: s, at: 'end' } : { after: s };
        else if (L.key === 'css' && L.inside(it.cat)) { const r = [...flat].reverse().find(n => n.kind === 'rule'); if (r) t = { into: r, at: 'end' }; }
        else if (L.key === 'html') { const b = flat.find(n => n.tag === 'body'); if (b) t = { into: b, at: 'end' }; }
      }
      insert(it.code, t || {}, toWorld(at));
    }
    input.addEventListener('input', () => { hi = 0; draw(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { hi = Math.min(items.length - 1, hi + 1); draw(); list.querySelector('.hi')?.scrollIntoView({ block: 'nearest' }); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { hi = Math.max(0, hi - 1); draw(); list.querySelector('.hi')?.scrollIntoView({ block: 'nearest' }); e.preventDefault(); }
      else if (e.key === 'Enter') { pick(hi); e.preventDefault(); }
      else if (e.key === 'Escape') { closeMenu(); e.preventDefault(); }
      e.stopPropagation();
    });
    list.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) pick(+b.dataset.i); });
    draw();
    const v = $('.gw-view', el);
    const W = v.clientWidth, H = v.clientHeight;
    menuEl.style.left = Math.max(8, Math.min(at.x, W - 330)) + 'px';
    menuEl.style.top = Math.max(8, Math.min(at.y, H - 430)) + 'px';
    setTimeout(() => input.focus(), 10);
  }
  function closeMenu() { menuEl?.remove(); menuEl = null; }
  function nodeMenu(n, e) {
    const sl = [...sel].map(k => byKey.get(k)).filter(Boolean);
    IDE.menu(null, [
      { label: 'Edit…', key: 'Enter', run: () => edit(n) },
      ...(n.body ? [{ label: 'Edit whole block…', run: () => edit(n, true) }, { label: collapsed(n) ? 'Expand' : 'Collapse', run: () => toggleCol(n) }] : []),
      { label: 'Add block after…', run: () => openMenu(local(e), { after: n }) },
      ...(n.body ? [{ label: 'Add block inside…', run: () => openMenu(local(e), { into: n, at: 'end' }) }] : []),
      { label: 'Duplicate', key: 'Ctrl+D', run: () => duplicate([n]) },
      { label: 'Copy code', key: 'Ctrl+C', run: () => copy(sl.length ? sl : [n]) },
      { label: 'Show in code', run: () => showInCode(n) },
      '-',
      { label: sl.length > 1 ? `Delete ${sl.length} blocks` : 'Delete', key: 'Del', run: () => remove(sl.length ? sl : [n]) }
    ], { x: e.clientX, y: e.clientY });
  }
  function toggleCol(n) { if (st.col[n.key]) delete st.col[n.key]; else st.col[n.key] = 1; render(); saveState(); }
  function copy(list) { const t = list.map(n => src.slice(n.s, n.e)).join('\n'); navigator.clipboard?.writeText(t).then(() => IDE.toast(`Copied ${list.length} block${list.length === 1 ? '' : 's'}`, 'ok')).catch(() => {}); }
  async function paste() {
    let t = ''; try { t = await navigator.clipboard.readText(); } catch {}
    if (!t.trim()) return;
    const s = [...sel].map(k => byKey.get(k)).filter(Boolean).pop();
    insert(t.replace(/\s+$/, ''), s ? { after: s } : {}, s ? { x: s.x + 40, y: s.y + s.h + 30 } : toWorld(lastPtr));
  }
  function showInCode(n) {
    close();
    const before = src.slice(0, n.s), line = before.split('\n').length, col = n.s - before.lastIndexOf('\n');
    IDE.openFile(path, line, col, 0);
  }

  /* ---------- pointer + keys ---------- */
  function bind() {
    const v = $('.gw-view', el);
    const pts = new Map();
    let drag = null, pinch = null, press = null, lastTap = { k: '', t: 0 };
    v.addEventListener('pointerdown', e => {
      if (e.target.closest('.gm')) return;
      closeMenu();
      if (document.activeElement && document.activeElement !== v && !e.target.closest('input, textarea')) v.focus({ preventScroll: true });
      const p = local(e); lastPtr = p;
      pts.set(e.pointerId, p);
      v.setPointerCapture(e.pointerId);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s, c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, v: { ...view } }; drag = null; clearTimeout(press); return; }
      if (e.button === 2) return;
      const pinEl = e.target.closest('.pin.out'), nodeEl = e.target.closest('.gn');
      if (e.target.closest('[data-col]')) { const n = byKey.get(nodeEl.dataset.k); if (n) toggleCol(n); return; }
      if (pinEl && nodeEl) { drag = { type: 'wire', n: byKey.get(nodeEl.dataset.k), pin: pinEl.dataset.pin, p0: p }; return; }
      if (nodeEl) {
        const n = byKey.get(nodeEl.dataset.k);
        if (!n) return;
        if (e.shiftKey || e.ctrlKey || e.metaKey) { sel.has(n.key) ? sel.delete(n.key) : sel.add(n.key); }
        else if (!sel.has(n.key)) sel = new Set([n.key]);
        markSel();
        const moving = new Map();
        for (const k of sel) { const m = byKey.get(k); if (!m) continue; const go = x => { if (x.el) moving.set(x.key, { n: x, x: x.x, y: x.y }); if (x.body && !collapsed(x)) x.body.forEach(go); }; go(m); }
        drag = { type: 'node', n, p0: p, moving, moved: false };
        return;
      }
      if (e.shiftKey) { drag = { type: 'box', p0: p }; return; }
      drag = { type: 'pan', p0: p, v: { ...view }, moved: false };
      clearTimeout(press);
      press = setTimeout(() => { if (drag && drag.type === 'pan' && !drag.moved) { drag = null; openMenu(p, null); } }, 600);
    });
    v.addEventListener('pointermove', e => {
      const p = local(e);
      if (pts.has(e.pointerId)) pts.set(e.pointerId, p);
      lastPtr = p;
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y), c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const s = Math.min(2.5, Math.max(.15, pinch.s * d / pinch.d)), w = { x: (pinch.c.x - pinch.v.x) / pinch.v.s, y: (pinch.c.y - pinch.v.y) / pinch.v.s };
        view = { s, x: c.x - w.x * s, y: c.y - w.y * s }; applyView(); return;
      }
      if (!drag) return;
      const dx = p.x - drag.p0.x, dy = p.y - drag.p0.y;
      if (Math.hypot(dx, dy) > 4) { drag.moved = true; clearTimeout(press); }
      if (drag.type === 'pan') { view.x = drag.v.x + dx; view.y = drag.v.y + dy; applyView(); }
      else if (drag.type === 'node' && drag.moved) {
        const first = drag.moving.get(drag.n.key);
        const ox = snap(first.x + dx / view.s) - first.x, oy = snap(first.y + dy / view.s) - first.y;
        for (const m of drag.moving.values()) { m.n.x = m.x + ox; m.n.y = m.y + oy; m.n.el.style.transform = `translate(${m.n.x}px,${m.n.y}px)`; }
        wires();
      } else if (drag.type === 'wire') {
        const n = drag.n, a = { x: n.x + n.pinPos[drag.pin].x, y: n.y + n.pinPos[drag.pin].y }, b = toWorld(p);
        const dxx = Math.max(40, Math.abs(b.x - a.x) * .5);
        $('.w-temp', el).setAttribute('d', `M${a.x},${a.y} C${a.x + dxx},${a.y} ${b.x - dxx},${b.y} ${b.x},${b.y}`);
        v.querySelectorAll('.gn.drop').forEach(x => x.classList.remove('drop'));
        const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('.gn');
        if (over && over.dataset.k !== n.key) over.classList.add('drop');
      } else if (drag.type === 'box') {
        const b = $('.gw-box', el), x0 = Math.min(drag.p0.x, p.x), y0 = Math.min(drag.p0.y, p.y);
        Object.assign(b.style, { display: 'block', left: x0 + 'px', top: y0 + 'px', width: Math.abs(dx) + 'px', height: Math.abs(dy) + 'px' });
      }
    });
    const up = e => {
      pts.delete(e.pointerId);
      if (pinch) { if (pts.size < 2) { pinch = null; saveState(); } return; }
      clearTimeout(press);
      if (!drag) return;
      const p = local(e), d = drag; drag = null;
      if (d.type === 'pan') { if (d.moved) saveState(); else if (!e.shiftKey) { sel.clear(); markSel(); } }
      else if (d.type === 'node') {
        if (d.moved) { for (const m of d.moving.values()) st.pos[m.n.key] = { x: m.n.x, y: m.n.y }; saveState(); }
        else { const now = Date.now(); if (lastTap.k === d.n.key && now - lastTap.t < 380) { lastTap = { k: '', t: 0 }; edit(d.n); } else lastTap = { k: d.n.key, t: now }; }
      } else if (d.type === 'wire') {
        $('.w-temp', el).setAttribute('d', '');
        v.querySelectorAll('.gn.drop').forEach(x => x.classList.remove('drop'));
        const target = d.pin === 'body' ? { into: d.n, at: 'start' } : { after: d.n };
        const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('.gn');
        if (over && over.dataset.k !== d.n.key) { const t = byKey.get(over.dataset.k); if (t) move(t, target, null); }
        else if (!over && Math.hypot(p.x - d.p0.x, p.y - d.p0.y) > 20) openMenu(p, target);
      } else if (d.type === 'box') {
        const b = $('.gw-box', el); b.style.display = 'none';
        const a = toWorld(d.p0), c = toWorld(p), x0 = Math.min(a.x, c.x), x1 = Math.max(a.x, c.x), y0 = Math.min(a.y, c.y), y1 = Math.max(a.y, c.y);
        for (const n of visible()) if (n.x < x1 && n.x + n.w > x0 && n.y < y1 && n.y + n.h > y0) sel.add(n.key);
        markSel();
      }
    };
    v.addEventListener('pointerup', up);
    v.addEventListener('pointercancel', up);
    v.addEventListener('wheel', e => {
      if (e.target.closest('.gm')) return;
      e.preventDefault();
      if (e.ctrlKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) zoomAt(local(e), Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0015)));
      else { view.x -= e.deltaX; applyView(); }
    }, { passive: false });
    v.addEventListener('contextmenu', e => {
      e.preventDefault();
      const nodeEl = e.target.closest('.gn');
      if (nodeEl) { const n = byKey.get(nodeEl.dataset.k); if (n) { if (!sel.has(n.key)) { sel = new Set([n.key]); markSel(); } nodeMenu(n, e); } }
      else if (!e.target.closest('.gm')) openMenu(local(e), null);
    });
    el.addEventListener('click', e => {
      const b = e.target.closest('[data-g]'); if (!b) return;
      const a = b.dataset.g, v2 = $('.gw-view', el);
      if (a === 'close') close();
      else if (a === 'add') openMenu({ x: v2.clientWidth / 2 - 150, y: 70 }, null);
      else if (a === 'fit') fit();
      else if (a === 'in') zoomAt({ x: v2.clientWidth / 2, y: v2.clientHeight / 2 }, 1.2);
      else if (a === 'out') zoomAt({ x: v2.clientWidth / 2, y: v2.clientHeight / 2 }, 1 / 1.2);
      else if (a === 'snap') Settings.set('graph.snapToGrid', !G('graph.snapToGrid', true));
      else if (a === 'code') Settings.set('graph.showCode', !G('graph.showCode', true));
      else if (a === 'layout') { st.pos = {}; saveState(); render(); fit(); }
      else if (a === 'agent') { el.classList.toggle(innerWidth <= 760 ? 'agent-open' : 'no-agent'); }
      else if (a === 'undo') undoIt(true);
      else if (a === 'redo') undoIt(false);
      else if (a === 'help') help();
    });
  }
  function markSel() { visible().forEach(n => n.el?.classList.toggle('sel', sel.has(n.key))); }
  function onKey(e) {
    if (!el) return;
    if (e.target.closest && e.target.closest('input, textarea, select, .dialog, #agentArea, [contenteditable]')) return;
    const k = e.key, c = e.ctrlKey || e.metaKey, selN = [...sel].map(x => byKey.get(x)).filter(Boolean);
    let hit = true;
    if (e.shiftKey && !c && (k === 'A' || k === 'a')) openMenu(lastPtr, null);
    else if (k === 'Delete' || k === 'Backspace') { if (selN.length) remove(selN); }
    else if (c && !e.shiftKey && (k === 'z' || k === 'Z')) undoIt(true);
    else if (c && ((e.shiftKey && (k === 'z' || k === 'Z')) || k === 'y')) undoIt(false);
    else if (c && (k === 'd' || k === 'D')) duplicate(selN);
    else if (c && (k === 'a' || k === 'A')) { visible().forEach(n => sel.add(n.key)); markSel(); }
    else if (c && (k === 'c' || k === 'C')) { if (selN.length) copy(selN); }
    else if (c && (k === 'v' || k === 'V')) paste();
    else if (!c && (k === 'f' || k === 'F')) fit(selN);
    else if (k === 'Home') fit();
    else if (k === 'Enter' && selN.length === 1) edit(selN[0]);
    else if (!c && (k === 'g' || k === 'G')) Settings.set('graph.snapToGrid', !G('graph.snapToGrid', true));
    else if (k === 'Escape') { if (menuEl) closeMenu(); else if (sel.size) { sel.clear(); markSel(); } else close(); }
    else if (!c && (k === '=' || k === '+')) zoomAt({ x: $('.gw-view', el).clientWidth / 2, y: $('.gw-view', el).clientHeight / 2 }, 1.2);
    else if (!c && k === '-') zoomAt({ x: $('.gw-view', el).clientWidth / 2, y: $('.gw-view', el).clientHeight / 2 }, 1 / 1.2);
    else hit = false;
    if (hit) { e.preventDefault(); e.stopPropagation(); }
  }
  function help() {
    IDE.dialog({ title: 'Code Graph shortcuts', wide: true, html: `<div class="gw-help">${[
      ['Shift+A', 'Add a block (also right-click or long-press empty space)'], ['Drag a block', 'Move it (blocks inside move with it)'], ['Drag from a white pin', 'Connect: drop on a block to move it there, or on empty space to add a new block'],
      ['Double-tap / Enter', 'Edit the block\'s code'], ['Delete', 'Delete selected blocks'], ['Ctrl+D', 'Duplicate'], ['Ctrl+C / Ctrl+V', 'Copy / paste blocks as code'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
      ['Shift+drag', 'Box select'], ['Ctrl+A', 'Select all'], ['F / Home', 'Frame selection / frame everything'], ['G', 'Grid snapping on or off'], ['Pinch / mouse wheel', 'Zoom'], ['Esc', 'Deselect, then close the graph']
    ].map(([a, b]) => `<div class="row" style="padding:0 8px"><kbd>${esc(a)}</kbd><span class="nm">${esc(b)}</span></div>`).join('')}</div>` });
  }

  /* ---------- open / close ---------- */
  function open() {
    const p = IDE.activePath();
    if (!p) return IDE.toast('Open a code file first, then open the graph', 'err');
    if (el) close();
    path = p; lang = IDE.langOf(p); src = IDE.getText(p);
    view = { x: 60, y: 60, s: 1 }; sel = new Set(); undo = []; redo = [];
    loadState();
    el = document.createElement('div');
    el.className = 'gw';
    el.innerHTML = `<div class="gw-bar">
        <i class="codicon codicon-circuit-board"></i><b>Graph</b><span class="gw-file">${esc(p)}</span><span class="gw-lang">${esc(lang)}</span><span class="gw-count"></span><span class="grow"></span>
        <button data-g="add" title="Add block (Shift+A)"><i class="codicon codicon-add"></i><span>Add</span></button>
        <button data-g="undo" title="Undo (Ctrl+Z)"><i class="codicon codicon-discard"></i></button><button data-g="redo" title="Redo (Ctrl+Y)"><i class="codicon codicon-redo"></i></button>
        <span class="gw-sep"></span>
        <button data-g="out" title="Zoom out"><i class="codicon codicon-zoom-out"></i></button><span class="gw-zoom">100%</span><button data-g="in" title="Zoom in"><i class="codicon codicon-zoom-in"></i></button>
        <button data-g="fit" title="Frame everything (Home)"><i class="codicon codicon-screen-full"></i></button>
        <span class="gw-sep"></span>
        <button data-g="snap" class="gw-snap" title="Grid snapping (G)"><i class="codicon codicon-layout"></i><span>Snap</span></button>
        <button data-g="code" class="gw-code" title="Show code inside blocks"><i class="codicon codicon-code"></i></button>
        <button data-g="layout" title="Auto layout (forget moved positions)"><i class="codicon codicon-wand"></i></button>
        <button data-g="help" title="Shortcuts"><i class="codicon codicon-keyboard"></i></button>
        <button data-g="agent" title="Show or hide Barn Agent"><i class="codicon codicon-sparkle"></i></button>
        <button data-g="close" title="Close graph (Esc)"><i class="codicon codicon-close"></i></button></div>
      <div class="gw-main"><div class="gw-view" tabindex="-1"><div class="gw-world"><svg class="gw-wires" width="1" height="1"></svg></div><div class="gw-box"></div>
        <div class="gw-empty" hidden><p>This file is empty.</p><p class="muted">Press <kbd>Shift+A</kbd> or tap <b>Add</b> to add your first block.</p></div>
        <div class="gw-hint"><kbd>Shift+A</kbd> add · drag a white pin to connect · double-tap to edit · <kbd>Del</kbd> delete</div></div>
        <div class="gw-agent"></div></div>`;
    document.body.appendChild(el);
    // Barn Agent moves into the right side of the graph window
    const area = $('#agentArea');
    if (area) { agentHome = { parent: area.parentNode, next: area.nextSibling, closed: area.classList.contains('closed') }; area.classList.remove('closed'); area.classList.add('in-graph'); $('.gw-agent', el).appendChild(area); }
    reparse(); bind(); syncButtons(); render();
    if (!st.view) fit();
    document.addEventListener('keydown', onKey, true);
    timer = setInterval(() => {
      if (busy || !el) return;
      const cur = IDE.getText(path);
      if (cur !== src) { src = cur; reparse(); render(); }
    }, 700);
    $('.gw-view', el).focus();
  }
  function syncButtons() {
    if (!el) return;
    $('.gw-snap', el).classList.toggle('on', !!G('graph.snapToGrid', true));
    $('.gw-code', el).classList.toggle('on', !!G('graph.showCode', true));
  }
  function close() {
    if (!el) return;
    closeMenu();
    clearInterval(timer);
    document.removeEventListener('keydown', onKey, true);
    const area = $('#agentArea', el);
    if (area && agentHome) { area.classList.remove('in-graph'); area.classList.toggle('closed', agentHome.closed); agentHome.parent.insertBefore(area, agentHome.next); }
    saveState();
    el.remove(); el = null;
  }
  if (typeof Settings !== 'undefined' && Settings.on) Settings.on(ids => { if (!el) return; syncButtons(); if (!ids || ids.some(i => /^graph\./.test(i))) render(); });
  return { open, close, get isOpen() { return !!el; } };
})();
