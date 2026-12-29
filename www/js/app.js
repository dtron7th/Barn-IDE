/* Barn IDE — workbench: projects, explorer, tabs, editor, search, source control,
   preview, panel, menus, command palette, settings and touch layout. */
const IDE = window.IDE = {};
/* small event bus: extensions listen for file and project changes */
IDE.subs = {}; IDE.on = (n, f) => (IDE.subs[n] ||= []).push(f); IDE.emit = (n, ...a) => (IDE.subs[n] || []).forEach(f => { try { f(...a); } catch (e) { console.error(e); } });
(() => {
  /* mouse wheel button anywhere: no browser autoscroll, middle-click paste or "open in new window".
     Middle-click on a tab still closes it and the graph still pans (they use pointer / auxclick events). */
  document.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); }, true);
  document.addEventListener('auxclick', e => { if (e.button === 1) e.preventDefault(); }, true);
  /* ================= state ================= */
  let P = null;                 // open project record
  const F = new Map();          // path -> file record
  let tabs = [];                // [{id, kind:'file'|'diff'|'media', path}]
  let activeTab = null;         // tab id
  let mon = null, ed = null, diffEd = null;
  let expanded = new Set();
  let selPath = '';
  let consoleLines = [];
  let previewPath = '';
  let deferredInstall = null;
  const viewStates = new Map();
  const ANDROID = !!window.BarnAndroid;
  const S = k => { try { return localStorage.getItem('barn.' + k); } catch { return null; } };
  const SS = (k, v) => { try { v == null ? localStorage.removeItem('barn.' + k) : localStorage.setItem('barn.' + k, v); } catch {} };
  const G = id => Settings.get(id);
  const opt = {
    get fontSize() { return G('editor.fontSize'); },
    get tabSize() { return G('editor.tabSize'); },
    get autoSave() { return G('files.autoSave') !== 'off'; },
    get keys() { return G('barn.extraKeys'); }
  };
  const isTouch = () => G('barn.touchLayout') === 'on' || (G('barn.touchLayout') === 'auto' && matchMedia('(pointer: coarse)').matches);
  const SETTINGS_PATH = 'settings.json';

  /* ================= small UI kit ================= */
  function toast(msg, kind = '', ms = 3500) {
    const t = document.createElement('div');
    t.className = 'toast ' + kind;
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), ms);
  }
  const status = (m) => { $('#sbMsg').textContent = m || ''; };

  let overlayClose = null;
  function overlay(dim, onClose) {
    const o = $('#overlay');
    o.hidden = false; o.className = dim ? 'dim' : '';
    overlayClose = onClose;
  }
  function closeOverlay() {
    $('#overlay').hidden = true;
    $$('.menu,.palette,.dialog').forEach(m => m.remove());
    $$('#menubar>button.open').forEach(b => b.classList.remove('open'));
    const f = overlayClose; overlayClose = null; f && f();
  }

  /* Context / dropdown menu. items: {label, key, run, disabled, check} or '-' */
  function menu(anchor, items, at) {
    $$('.menu').forEach(m => m.remove());
    if (!$('#overlay').hidden && !$('.menu')) { /* keep dialog */ }
    overlay(false);
    const m = document.createElement('div');
    m.className = 'menu';
    m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' :
      `<button data-i="${i}" ${it.disabled ? 'disabled' : ''}><span class="ck">${it.check ? '<i class="codicon codicon-check"></i>' : ''}</span>${esc(it.label)}${it.key ? `<span class="k">${esc(it.key)}</span>` : ''}</button>`).join('');
    document.body.appendChild(m);
    const r = at || anchor.getBoundingClientRect();
    let x = at ? at.x : r.left, y = at ? at.y : r.bottom + 2;
    const w = m.offsetWidth, h = m.offsetHeight;
    if (x + w > innerWidth - 4) x = Math.max(4, innerWidth - w - 4);
    if (y + h > innerHeight - 4) y = Math.max(4, (at ? at.y : r.top) - h);
    m.style.left = x / uiZ + 'px'; m.style.top = y / uiZ + 'px';
    m.addEventListener('click', e => {
      const b = e.target.closest('button[data-i]');
      if (!b) return;
      const it = items[+b.dataset.i];
      closeOverlay();
      it.run && it.run();
    });
    return m;
  }

  /* Dialog: returns a promise of {btn, v:{id:value}} or null when dismissed */
  function dialog({ title, text = '', html = '', fields = [], buttons = [{ label: 'OK', value: 'ok', primary: true }], wide = false, onOpen }) {
    return new Promise(res => {
      closeOverlay();
      overlay(true, () => res(null));
      const d = document.createElement('div');
      d.className = 'dialog' + (wide ? ' wide' : '');
      d.innerHTML = `<h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}${html}
        ${fields.map(f => f.type === 'check' ? `<label class="chk"><input type="checkbox" id="dlg_${f.id}" ${f.value ? 'checked' : ''}> ${esc(f.label)}</label>`
        : f.type === 'select' ? `<label for="dlg_${f.id}">${esc(f.label)}</label><select id="dlg_${f.id}">${f.options.map(o => `<option value="${esc(o[0])}" ${o[0] === f.value ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>`
        : f.type === 'area' ? `<label for="dlg_${f.id}">${esc(f.label)}</label><textarea id="dlg_${f.id}" rows="${f.rows || 4}" placeholder="${esc(f.placeholder || '')}">${esc(f.value || '')}</textarea>`
        : `<label for="dlg_${f.id}">${esc(f.label)}</label><input id="dlg_${f.id}" type="${f.type || 'text'}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}" autocomplete="off" spellcheck="false" autocapitalize="off">`).join('')}
        <div class="btns">${buttons.map(b => `<button class="btn ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''}" data-v="${esc(b.value)}">${esc(b.label)}</button>`).join('')}</div>`;
      document.body.appendChild(d);
      const vals = () => Object.fromEntries(fields.map(f => [f.id, f.type === 'check' ? $('#dlg_' + f.id).checked : $('#dlg_' + f.id).value]));
      const finish = v => { overlayClose = null; const out = v === null ? null : { btn: v, v: vals() }; d.remove(); $('#overlay').hidden = true; res(out); };
      d.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) finish(b.dataset.v); });
      d.addEventListener('keydown', e => {
        if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); finish((buttons.find(b => b.primary) || buttons[0]).value); }
        if (e.key === 'Escape') finish(null);
      });
      const first = d.querySelector('input:not([type=checkbox]),textarea,select');
      if (first) { first.focus(); if (/^(text|search|url)$/.test(first.type) && first.value) { const dot = first.value.lastIndexOf('.'); try { first.setSelectionRange(0, dot > 0 ? dot : first.value.length); } catch {} } }
      onOpen && onOpen(d);
    });
  }
  async function ask(title, label, value = '', placeholder = '') {
    const r = await dialog({ title, fields: [{ id: 'x', label, value, placeholder }], buttons: [{ label: 'Cancel', value: 'no' }, { label: 'OK', value: 'ok', primary: true }] });
    return r && r.btn === 'ok' ? r.v.x.trim() : null;
  }
  async function confirmBox(title, text, yes = 'Delete', danger = true) {
    const r = await dialog({ title, text, buttons: [{ label: 'Cancel', value: 'no' }, { label: yes, value: 'yes', primary: !danger, danger }] });
    return r && r.btn === 'yes';
  }

  /* ================= projects ================= */
  async function listProjects() { return (await Store.all('projects')).sort((a, b) => (b.opened || 0) - (a.opened || 0)); }
  const saveProject = () => P && Store.put('projects', P);
  let projTimer;
  const saveProjectSoon = () => { clearTimeout(projTimer); projTimer = setTimeout(saveProject, 400); };
  const strip = ({ model, ...r }) => r;

  async function createProject(name, files = [], gh = null) {
    const p = { id: uid(), name, gh, deleted: {}, folders: [], created: Date.now(), opened: Date.now(), tabs: [], active: null };
    await Store.put('projects', p);
    await Store.putMany('files', files.map(f => ({ ...f, pid: p.id })));
    return p;
  }

  async function openProject(id) {
    writeDrafts();
    await Store.flush();
    if (P) { P.tabs = tabs.filter(t => t.kind === 'file').map(t => t.path); P.active = tabs.find(t => t.id === activeTab)?.path || null; await saveProject(); }
    for (const r of F.values()) r.model?.dispose();
    F.clear(); tabs = []; activeTab = null; viewStates.clear();
    const p = await Store.get('projects', id);
    if (!p) return toast('Project not found', 'err');
    P = p; P.deleted ||= {}; P.folders ||= [];
    P.opened = Date.now(); saveProject();
    (await Store.all('files', id)).forEach(r => F.set(r.path, r));
    IDE.project = P;
    loadDrafts();
    try { expanded = new Set(JSON.parse(S('exp.' + P.id) || '[]')); } catch { expanded = new Set(); }
    SS('lastProject', P.id);
    $('#projectName').textContent = P.name.toUpperCase();
    $('#projectGh').hidden = !P.gh;
    $('#cmdCenterText').textContent = 'Barn IDE — ' + P.name;
    document.title = P.name + ' — Barn IDE';
    previewPath = '';
    closePreview();
    renderTree(); renderScm(); renderRun(); updateBranch();
    Terminal.reset();
    (P.tabs || []).filter(t => F.has(t)).forEach(t => addTab('file', t, false));
    if (P.active && F.has(P.active)) openFile(P.active); else if (tabs.length) activate(tabs[0].id); else showStartEditor();
    Agent.renderAll();
    runSearch();
    IDE.emit('project');
  }

  const SAMPLE = {
    'index.html': `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Hello from Barn IDE</title>
  <link rel="stylesheet" href="css/style.css">
</head>
<body>
  <main>
    <h1>Hello, Barn IDE</h1>
    <p>Edit this page and watch the preview update as you type.</p>
    <button id="count">Clicked 0 times</button>
  </main>
  <script src="js/main.js"></script>
</body>
</html>
`,
    'css/style.css': `body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  font-family: system-ui, sans-serif;
  background: #10223a;
  color: #f4f7fb;
}

main { text-align: center; padding: 24px; }

button {
  font-size: 18px;
  padding: 12px 22px;
  border: 0;
  border-radius: 10px;
  background: #3b82f6;
  color: white;
}
`,
    'js/main.js': `const btn = document.getElementById('count');
let clicks = 0;

btn.addEventListener('click', () => {
  clicks++;
  btn.textContent = \`Clicked \${clicks} time\${clicks === 1 ? '' : 's'}\`;
  console.log('clicks:', clicks);
});
`,
    'README.md': `# Welcome to Barn IDE

- **Explorer** (left) — your files. Long-press a file for more options.
- **Preview** — tap the broadcast icon in the status bar, or press F5.
- **Source Control** — clone a GitHub repo, edit, then Commit & Push.
- **Agent** (right) — ask Barn to build or fix things. Add your Anthropic API key in Settings first.
- **Terminal** — type \`help\` for commands like \`ls\`, \`git status\` and \`preview\`.
`
  };
  async function sampleProject() {
    const files = Object.entries(SAMPLE).map(([path, text]) => ({ path, text, binary: false }));
    return createProject('Welcome', files);
  }

  /* ================= files ================= */
  const paths = () => [...F.keys()].sort();
  function folderSet() {
    const s = new Set(P?.folders || []);
    for (const p of F.keys()) { let d = dirName(p); while (d) { s.add(d); d = dirName(d); } }
    return s;
  }
  const isDir = d => folderSet().has(d);
  function listDir(dir) {
    if (dir && !isDir(dir)) return null;
    const pre = dir ? dir + '/' : '', out = new Map();
    for (const p of [...F.keys(), ...folderSet()]) {
      if (!p.startsWith(pre) || p === dir) continue;
      const rest = p.slice(pre.length), name = rest.split('/')[0];
      if (!out.has(name)) out.set(name, { name, dir: rest.includes('/') || folderSet().has(pre + name) && !F.has(pre + name) });
    }
    const order = G('explorer.sortOrder');
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    const sorter = order === 'mixed' ? byName
      : order === 'filesFirst' ? (a, b) => (a.dir - b.dir) || byName(a, b)
      : order === 'type' ? (a, b) => (b.dir - a.dir) || extOf(a.name).localeCompare(extOf(b.name)) || byName(a, b)
      : (a, b) => (b.dir - a.dir) || byName(a, b);
    return [...out.values()].sort(sorter);
  }
  const hidden = p => Settings.excluded(p, ['files.exclude']);
  const visiblePaths = () => paths().filter(p => !hidden(p));

  function statusOf(r) {
    if (!P?.gh) return '';
    if (r.binary) return !r.origSha ? 'A' : r.sha !== r.origSha ? 'M' : '';
    if (r.orig == null && !r.sha) return 'A';
    return r.text !== r.orig ? 'M' : '';
  }
  function changes() {
    const out = [];
    for (const [path, r] of F) {
      const st = statusOf(r);
      if (st) { const d = r.binary ? { add: 0, del: 0 } : lineDiffLite(r.orig, r.text); out.push({ path, status: st, rec: r, ...d }); }
    }
    for (const path of Object.keys(P?.deleted || {})) if (!F.has(path)) out.push({ path, status: 'D', add: 0, del: 0 });
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }
  function lineDiffLite(a, b) {
    const A = (a || '').split('\n'), B = (b || '').split('\n');
    if (a == null) return { add: B.length, del: 0 };
    const setA = new Map(); A.forEach(l => setA.set(l, (setA.get(l) || 0) + 1));
    let common = 0; B.forEach(l => { const c = setA.get(l); if (c) { common++; setA.set(l, c - 1); } });
    return { add: B.length - common, del: A.length - common };
  }

  const emitFile = (op, r) => { if (IDE.subs.file && !r.stub) IDE.emit('file', op, r.path, r.binary ? b64ToBytes(r.b64 || '') : r.text || ''); };
  function persist(r) {
    if (r.text != null && !r.binary) r.size = r.text.length;
    Store.queue(r);
    dropDraft(r.path);
    emitFile('save', r);
    if (previewOpen() && G('livePreview.autoRefresh')) reloadPreviewSoon();
  }
  let changeTimer;
  function changed(path) {
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => { renderTreeStatus(); renderScm(); outline(); }, 250);
  }

  /* ---- saving, like VS Code: files.autoSave off | afterDelay | onFocusChange | onWindowChange ---- */
  const autoTimers = new Map();
  function edited(r) {
    if (!r.unsaved) { r.unsaved = true; renderTabs(); }
    const mode = G('files.autoSave');
    if (mode === 'afterDelay') {
      clearTimeout(autoTimers.get(r.path));
      autoTimers.set(r.path, setTimeout(() => { autoTimers.delete(r.path); if (r.unsaved && F.get(r.path) === r) saveRec(r); }, Math.max(100, +G('files.autoSaveDelay') || 1000)));
    }
  }
  /* Save one file. explicit = Ctrl+S / Save command: also runs the on-save settings */
  async function saveRec(r, explicit = false) {
    if (!r || r.binary) return;
    if (explicit && r.model && !r.model.isDisposed()) {
      if (G('editor.formatOnSave') && ed && ed.getModel() === r.model) { try { await ed.getAction('editor.action.formatDocument')?.run(); } catch {} }
      let t = r.model.getValue(), o = t;
      if (G('files.trimTrailingWhitespace')) t = t.replace(/[ \t]+$/gm, '');
      if (G('files.trimFinalNewlines')) t = t.replace(/(\r?\n)+$/, '$1');
      if (G('files.insertFinalNewline') && t && !/\n$/.test(t)) t += r.model.getEOL();
      if (t !== o) { const sel = ed?.getModel() === r.model ? ed.getSelections() : null; r.model.pushEditOperations([], [{ range: r.model.getFullModelRange(), text: t }], () => sel); }
    }
    if (r.model && !r.model.isDisposed()) r.text = r.model.getValue();
    clearTimeout(autoTimers.get(r.path)); autoTimers.delete(r.path);
    r.unsaved = false;
    persist(r);
    renderTabs();
  }
  const unsavedRecs = () => [...F.values()].filter(r => r.unsaved);
  function saveUnsaved() { unsavedRecs().forEach(r => saveRec(r)); }
  /* hot exit: unsaved edits survive closing the app */
  const draftKey = () => 'drafts.' + (P?.id || '');
  function writeDrafts() {
    if (!P) return;
    const d = {}; unsavedRecs().forEach(r => { d[r.path] = r.model ? r.model.getValue() : r.text; });
    SS(draftKey(), Object.keys(d).length ? JSON.stringify(d) : null);
  }
  function dropDraft(path) {
    const raw = S(draftKey()); if (!raw) return;
    try { const d = JSON.parse(raw); if (path in d) { delete d[path]; SS(draftKey(), Object.keys(d).length ? JSON.stringify(d) : null); } } catch {}
  }
  function loadDrafts() {
    try { const d = JSON.parse(S(draftKey()) || '{}'); for (const [p, t] of Object.entries(d)) { const r = F.get(p); if (r && !r.binary && r.text !== t) { r.text = t; r.unsaved = true; } } } catch {}
  }

  function createFile(path, text = '', { open = true, binary = false, b64 = null } = {}) {
    path = path.replace(/^\/+/, '').replace(/\/+/g, '/');
    if (!path || path.endsWith('/')) throw new Error('Enter a file name');
    if (F.has(path)) throw new Error(path + ' already exists');
    const r = binary ? { pid: P.id, path, binary: true, b64, size: Math.floor((b64 || '').length * 3 / 4) } : { pid: P.id, path, text, binary: false };
    if (P.deleted[path]) { r.orig = null; } // re-adding a deleted path counts as a change
    F.set(path, r);
    let d = dirName(path); while (d) { expanded.add(d); d = dirName(d); }
    saveExpanded();
    Store.put('files', strip(r));
    emitFile('create', r);
    renderTree(); changed(path);
    if (open) openFile(path);
    return r;
  }
  function setText(path, text) {
    const r = F.get(path);
    if (!r || r.binary) return;
    if (r.model && !r.model.isDisposed()) {
      if (r.model.getValue() !== text) r.model.pushEditOperations([], [{ range: r.model.getFullModelRange(), text }], () => null);
      saveRec(r);
    } else { r.text = text; r.unsaved = false; persist(r); changed(path); }
    if (tabs.find(t => t.id === activeTab)?.path === path && !mon) $('#basicEd') && ($('#basicEd').value = text);
  }
  function mkdir(path) {
    path = path.replace(/^\/+|\/+$/g, '');
    if (!path) return;
    if (!P.folders.includes(path)) P.folders.push(path);
    let d = path; while (d) { expanded.add(d); d = dirName(d); }
    saveExpanded(); saveProject(); renderTree();
  }
  async function deletePath(path, force = false) {
    const isFolder = !F.has(path) && isDir(path);
    if (!F.has(path) && !isFolder) throw new Error('Not found: ' + path);
    const victims = isFolder ? paths().filter(p => p.startsWith(path + '/')) : [path];
    if (!force && G('explorer.confirmDelete') && !await confirmBox(`Delete ${baseName(path)}?`, isFolder ? `This deletes the folder and the ${victims.length} file${victims.length === 1 ? '' : 's'} in it from this project.` : 'This deletes the file from this project.')) return false;
    for (const p of victims) {
      const r = F.get(p);
      if (r.origSha || r.sha) P.deleted[p] = r.origSha || r.sha;
      closeTabsFor(p);
      r.model?.dispose();
      F.delete(p);
      IDE.emit('file', 'delete', p);
      await Store.del('files', [P.id, p]);
    }
    if (isFolder) P.folders = P.folders.filter(f => f !== path && !f.startsWith(path + '/'));
    saveProject(); renderTree(); changed(path);
    return true;
  }
  async function renamePath(from, to) {
    to = to.replace(/^\/+|\/+$/g, '');
    if (!to || from === to) return;
    const isFolder = !F.has(from) && isDir(from);
    const moves = isFolder ? paths().filter(p => p.startsWith(from + '/')).map(p => [p, to + p.slice(from.length)]) : [[from, to]];
    for (const [, b] of moves) if (F.has(b)) throw new Error(b + ' already exists');
    for (const [a, b] of moves) {
      const r = F.get(a);
      if (r.model) r.text = r.model.getValue();
      const n = { ...strip(r), path: b, sha: null, orig: null, origSha: null };
      if (r.origSha || r.sha) P.deleted[a] = r.origSha || r.sha;
      if (P.deleted[b]) delete P.deleted[b];
      const wasOpen = tabs.some(t => t.path === a && t.kind === 'file');
      closeTabsFor(a); r.model?.dispose(); F.delete(a);
      await Store.del('files', [P.id, a]);
      F.set(b, n); await Store.put('files', n);
      IDE.emit('file', 'delete', a); emitFile('create', n);
      if (wasOpen) addTab('file', b, false);
    }
    if (isFolder) P.folders = P.folders.map(f => f === from || f.startsWith(from + '/') ? to + f.slice(from.length) : f);
    expanded.add(dirName(to));
    saveProject(); renderTree(); renderTabs(); changed(to);
    if (!isFolder) openFile(to);
  }
  async function discard(path) {
    const r = F.get(path);
    if (r) {
      if (r.binary) { if (!r.origSha) return deletePath(path); toast('Pull to restore binary files'); return; }
      if (r.orig == null) return deletePath(path);
      setText(path, r.orig);
    } else if (P.deleted[path]) {
      try {
        const rec = await GH.fetchStub(P.gh, { path, sha: P.deleted[path] });
        delete P.deleted[path];
        const n = { ...rec, pid: P.id }; F.set(path, n); await Store.put('files', n); saveProject(); renderTree(); changed(path);
      } catch (e) { toast(e.message, 'err'); }
    }
  }

  /* ================= explorer tree ================= */
  const ICONS = {
    html: ['&lt;&gt;', '#e37933'], htm: ['&lt;&gt;', '#e37933'], css: ['{ }', '#42a5f5'], scss: ['{ }', '#cd6799'], less: ['{ }', '#3d6db3'],
    js: ['JS', '#f1dd3f'], mjs: ['JS', '#f1dd3f'], cjs: ['JS', '#f1dd3f'], jsx: ['JSX', '#61dafb'], ts: ['TS', '#3178c6'], tsx: ['TSX', '#3178c6'],
    json: ['{ }', '#cbcb41'], md: ['M↓', '#519aba'], py: ['py', '#4b8bbe'], cs: ['C#', '#9b4f96'], java: ['J', '#e76f00'], c: ['C', '#a8b9cc'], cpp: ['C++', '#00599c'],
    h: ['h', '#a8b9cc'], go: ['go', '#00add8'], rs: ['rs', '#dea584'], php: ['php', '#8892bf'], rb: ['rb', '#cc342d'], sh: ['$_', '#89e051'],
    yml: ['yml', '#cb171e'], yaml: ['yml', '#cb171e'], xml: ['&lt;/&gt;', '#e37933'], svg: ['svg', '#ffb13b'], txt: ['≡', '#9d9d9d'], sql: ['db', '#e38c00'],
    lua: ['lua', '#000080'], kt: ['kt', '#a97bff'], swift: ['sw', '#f05138'], shader: ['sh', '#5c8ac7'], glsl: ['gl', '#5686a5'], gd: ['gd', '#478cbf']
  };
  function fileIcon(p) {
    const themed = ExtRuntime.fileIcon(p); if (themed) return themed;
    const e = extOf(p);
    if (IMAGE_EXT.has(e) && e !== 'svg') return `<i class="codicon codicon-file-media ficon" style="color:#a074c4"></i>`;
    if (BINARY_EXT.has(e)) return `<i class="codicon codicon-file-binary ficon" style="color:#9d9d9d"></i>`;
    const ic = ICONS[e];
    return ic ? `<span class="ficon" style="color:${ic[1]}">${ic[0]}</span>` : `<i class="codicon codicon-file ficon" style="color:var(--ink2)"></i>`;
  }
  const saveExpanded = () => P && SS('exp.' + P.id, JSON.stringify([...expanded]));
  function renderTree() {
    if (!P) return;
    const tree = $('#tree');
    const st = new Map();
    for (const [p, r] of F) st.set(p, statusOf(r));
    const dirSt = new Map();
    for (const [p, s] of st) if (s) { let d = dirName(p); while (d) { if (!dirSt.has(d)) dirSt.set(d, 'M'); d = dirName(d); } }
    const act = tabs.find(t => t.id === activeTab)?.path;
    const rows = [];
    const ind = +G('workbench.tree.indent') || 14, colors = G('explorer.decorations.colors'), badges = G('explorer.decorations.badges');
    if (!P.gh || (!colors && !badges)) st.clear(), dirSt.clear();
    const walk = (dir, depth) => {
      for (const it of listDir(dir) || []) {
        const p = dir ? dir + '/' + it.name : it.name;
        if (hidden(p)) continue;
        const pad = 8 + depth * ind;
        if (it.dir) {
          const open = expanded.has(p);
          rows.push(`<div class="row${selPath === p ? ' sel' : ''}" data-p="${esc(p)}" data-dir="1" style="padding-left:${pad}px;--d:${depth}"><span class="tw"><i class="codicon codicon-chevron-${open ? 'down' : 'right'}"></i></span>${ExtRuntime.folderIcon(it.name, open)}<span class="nm ${colors && dirSt.has(p) ? 'st-M' : ''}">${esc(it.name)}</span>${badges && dirSt.has(p) ? '<span class="st st-M" style="font-size:16px">•</span>' : ''}</div>`);
          if (open) walk(p, depth + 1);
        } else {
          const s = st.get(p) || '', r = F.get(p);
          rows.push(`<div class="row${selPath === p ? ' sel' : ''}${act === p ? ' active-file' : ''}" data-p="${esc(p)}" style="padding-left:${pad + 2}px;--d:${depth}"><span class="tw"></span>${fileIcon(p)}<span class="nm ${colors && s ? 'st-' + s : ''}" ${r.stub ? 'style="opacity:.6"' : ''}>${esc(it.name)}</span>${badges && s ? `<span class="st st-${s}">${s === 'A' ? 'U' : s}</span>` : ''}</div>`);
        }
      }
    };
    walk('', 0);
    tree.innerHTML = rows.join('') || `<div class="pad"><p class="muted">This project is empty.</p><button class="btn primary" data-cmd="file.newFile">New file</button><button class="btn" data-cmd="project.importFolder">Import folder</button><button class="btn" data-cmd="git.clone">Import GitHub repo</button></div>`;
    $('#projectGh').hidden = !P.gh;
  }
  const renderTreeStatus = renderTree;

  function treeContext(p, isDirRow, at) {
    const items = [];
    const dir = isDirRow ? p : dirName(p);
    items.push({ label: 'New File…', run: () => cmd('file.newFile', dir) }, { label: 'New Folder…', run: () => cmd('file.newFolder', dir) });
    if (p) {
      items.push('-');
      if (!isDirRow) {
        items.push({ label: 'Open', run: () => openFile(p) });
        if (/\.html?$/i.test(p)) items.push({ label: 'Open in Preview', run: () => openPreview(p) });
        if (P.gh && statusOf(F.get(p))) items.push({ label: 'Open Changes', run: () => openDiff(p) });
      }
      items.push({ label: 'Rename…', key: 'F2', run: () => renameDialog(p) },
        { label: 'Delete', key: 'Del', run: () => deletePath(p).catch(e => toast(e.message, 'err')) }, '-',
        { label: 'Copy Path', run: () => copyText(p) },
        !isDirRow && { label: 'Download', run: () => downloadFile(p) },
        { label: 'Import Files Here…', run: () => importFiles(dir) });
    } else items.push({ label: 'Import Files…', run: () => importFiles('') });
    const ext = p ? ExtRuntime.menuFor('explorer/context', { path: p, explorerResourceIsFolder: !!isDirRow }) : [];
    if (ext.length) items.push('-', ...ext.map(m => ({ label: m.label, run: () => ExtRuntime.runCommand(m.command, { $uri: ExtRuntime.uriOf(p) }).catch(e => toast(e.message, 'err')) })));
    menu(null, items.filter(Boolean), at);
  }
  async function renameDialog(p) {
    const n = await ask('Rename', 'New path', p);
    if (n && n !== p) renamePath(p, n).catch(e => toast(e.message, 'err'));
  }

  function bindTree() {
    const tree = $('#tree');
    let press = null;
    tree.addEventListener('click', e => {
      if (press?.fired) { press = null; return; }
      const row = e.target.closest('.row[data-p]');
      if (!row) return;
      const p = row.dataset.p;
      selPath = p;
      if (row.dataset.dir) { expanded.has(p) ? expanded.delete(p) : expanded.add(p); saveExpanded(); renderTree(); }
      else { openFile(p); if (innerWidth <= 900) toggleSidebar(false); }
    });
    tree.addEventListener('contextmenu', e => {
      e.preventDefault();
      const row = e.target.closest('.row[data-p]');
      treeContext(row?.dataset.p || '', !!row?.dataset.dir, { x: e.clientX, y: e.clientY });
    });
    /* long-press on touch opens the context menu */
    tree.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'touch') return;
      const row = e.target.closest('.row[data-p]');
      press = { x: e.clientX, y: e.clientY, fired: false, t: setTimeout(() => { press.fired = true; navigator.vibrate?.(15); treeContext(row?.dataset.p || '', !!row?.dataset.dir, { x: press.x, y: press.y }); }, 520) };
    });
    const cancel = e => { if (press && (!e.clientX || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10)) clearTimeout(press.t); };
    tree.addEventListener('pointermove', cancel);
    tree.addEventListener('pointerup', () => press && clearTimeout(press.t));
    tree.addEventListener('pointercancel', () => press && clearTimeout(press.t));
    tree.addEventListener('keydown', e => {
      if (!selPath) return;
      if (e.key === 'F2') renameDialog(selPath);
      if (e.key === 'Delete') deletePath(selPath).catch(er => toast(er.message, 'err'));
    });
    $('#projectHead').addEventListener('click', () => cmd('project.menu'));
  }

  /* ================= editor ================= */
  const LANG = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', json: 'json', html: 'html', htm: 'html',
    css: 'css', scss: 'scss', less: 'less', md: 'markdown', py: 'python', cs: 'csharp', java: 'java', c: 'c', h: 'cpp', cpp: 'cpp', hpp: 'cpp', cc: 'cpp',
    go: 'go', rs: 'rust', php: 'php', rb: 'ruby', sh: 'shell', bash: 'shell', yml: 'yaml', yaml: 'yaml', xml: 'xml', svg: 'xml', sql: 'sql', lua: 'lua',
    kt: 'kotlin', swift: 'swift', ps1: 'powershell', bat: 'bat', ini: 'ini', toml: 'ini', dart: 'dart', r: 'r', vue: 'html', webmanifest: 'json', gd: 'python' };
  /* languages added by extensions: file names and extensions they claim */
  const extLang = p => { const n = baseName(p).toLowerCase(); return mon?.languages.getLanguages().find(l => l.filenames?.some(f => f.toLowerCase() === n) || l.extensions?.some(e => n.endsWith(e.toLowerCase())))?.id; };
  const langOf = p => baseName(p).toLowerCase() === 'dockerfile' ? 'dockerfile' : LANG[extOf(p)] || extLang(p) || 'plaintext';

  function loadMonaco() {
    return new Promise(resolve => {
      if (!window.require) return resolve(null);
      const LOCAL = !!window.BARN_VENDOR;
      const V = LOCAL ? new URL('vendor/monaco/min/', location.href).href : 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/';
      window.MonacoEnvironment = LOCAL ? { getWorkerUrl: () => V + 'vs/base/worker/workerMain.js' } : { getWorkerUrl: () => URL.createObjectURL(new Blob([`self.MonacoEnvironment={baseUrl:'${V}'};importScripts('${V}vs/base/worker/workerMain.js');`], { type: 'text/javascript' })) };
      require.config({ paths: { vs: V + 'vs' } });
      const t = setTimeout(() => resolve(null), 20000);
      require(['vs/editor/editor.main'], () => { clearTimeout(t); resolve(window.monaco); }, () => { clearTimeout(t); resolve(null); });
    });
  }

  function editorOptions() {
    const t = isTouch();
    return {
      ...Settings.editorOptions(),
      automaticLayout: true, fixedOverflowWidgets: true, contextmenu: true,
      lineNumbersMinChars: t ? 3 : 4,
      scrollbar: { verticalScrollbarSize: G('editor.scrollbar.verticalScrollbarSize'), horizontalScrollbarSize: G('editor.scrollbar.horizontalScrollbarSize'), useShadows: false }
    };
  }
  const THEMES = {
    'Barn Dark': { mon: 'barn-dark', css: 'dark', bar: '#181818' },
    'Barn Light': { mon: 'barn-light', css: 'light', bar: '#f8f8f8' },
    'Barn Midnight': { mon: 'barn-midnight', css: 'midnight', bar: '#0b1220' },
    'High Contrast Dark': { mon: 'hc-black', css: 'hc', bar: '#000000' },
    'High Contrast Light': { mon: 'hc-light', css: 'hcl', bar: '#ffffff' }
  };
  const theme = () => THEMES[G('workbench.colorTheme')] || THEMES['Barn Dark'];
  /* color themes from extensions (extensions.js) */
  const BUILTIN_THEMES = Object.keys(THEMES);
  function registerTheme(label, def) {
    THEMES[label] = def;
    if (mon && def.def) try { mon.editor.defineTheme(def.mon, def.def); } catch (e) { console.warn(e); }
    const s = Settings.by['workbench.colorTheme'];
    if (s && !s.enum.includes(label)) s.enum.push(label);
    if (G('workbench.colorTheme') === label) applySettings(['workbench.colorTheme']);
  }
  function unregisterThemes(ext) {
    const s = Settings.by['workbench.colorTheme'];
    for (const [k, v] of Object.entries(THEMES)) if (v.ext === ext && !BUILTIN_THEMES.includes(k)) { delete THEMES[k]; if (s) s.enum = s.enum.filter(x => x !== k); }
  }
  let themeVars = [];
  function defineThemes() {
    mon.editor.defineTheme('barn-dark', { base: 'vs-dark', inherit: true, rules: [], colors: { 'editor.background': '#1f1f1f', 'editorGutter.background': '#1f1f1f', 'editor.lineHighlightBackground': '#ffffff0a', 'editor.lineHighlightBorder': '#00000000', 'editorStickyScroll.background': '#1f1f1f', 'minimap.background': '#1f1f1f' } });
    mon.editor.defineTheme('barn-light', { base: 'vs', inherit: true, rules: [], colors: { 'editor.background': '#ffffff', 'editorStickyScroll.background': '#ffffff' } });
    mon.editor.defineTheme('barn-midnight', { base: 'vs-dark', inherit: true,
      rules: [{ token: 'comment', foreground: '637777', fontStyle: 'italic' }, { token: 'keyword', foreground: 'c792ea' }, { token: 'string', foreground: 'ecc48d' }, { token: 'number', foreground: 'f78c6c' }, { token: 'tag', foreground: '7fdbca' }, { token: 'attribute.name', foreground: 'addb67' }, { token: 'type', foreground: 'ffcb8b' }, { token: 'delimiter', foreground: '89a4bb' }],
      colors: { 'editor.background': '#0f1a2e', 'editor.foreground': '#d6deeb', 'editorGutter.background': '#0f1a2e', 'editor.lineHighlightBackground': '#ffffff08', 'editorLineNumber.foreground': '#4b6479', 'editor.selectionBackground': '#1d3b53', 'minimap.background': '#0f1a2e', 'editorStickyScroll.background': '#0f1a2e', 'editorCursor.foreground': '#80a4c2' } });
  }

  function initEditor() {
    if (!mon) {
      $('#monacoHost').innerHTML = `<textarea id="basicEd" spellcheck="false" autocapitalize="off" style="width:100%;height:100%;border:0;border-radius:0;resize:none;background:var(--bg2);padding:10px 14px"></textarea>`;
      const ta = $('#basicEd');
      ta.addEventListener('input', () => { const p = tabs.find(t => t.id === activeTab)?.path; const r = F.get(p); if (r) { r.text = ta.value; edited(r); changed(p); } });
      ta.addEventListener('keydown', e => { if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, G('editor.insertSpaces') ? ' '.repeat(opt.tabSize) : '\t'); } });
      ta.addEventListener('blur', () => { if (G('files.autoSave') === 'onFocusChange') saveUnsaved(); });
      return;
    }
    defineThemes();
    mon.editor.setTheme(theme().mon);
    mon.languages.typescript.javascriptDefaults.setCompilerOptions({ target: mon.languages.typescript.ScriptTarget.ES2020, allowNonTsExtensions: true, allowJs: true, checkJs: false });
    mon.languages.json.jsonDefaults.setDiagnosticsOptions({ validate: true, allowComments: true, trailingCommas: 'ignore', enableSchemaRequest: false,
      schemas: [{ uri: 'barn://schemas/settings', fileMatch: ['barn-settings.json', '*/barn-settings.json', 'inmemory://barn/settings.json'], schema: Settings.schema() }] });
    ed = mon.editor.create($('#monacoHost'), { ...editorOptions(), model: null });
    ed.onDidChangeCursorPosition(e => { $('#sbPos').textContent = `Ln ${e.position.lineNumber}, Col ${e.position.column}`; });
    ed.onDidFocusEditorText(() => showKeys(true));
    ed.onDidBlurEditorText(() => {
      if (G('files.autoSave') === 'onFocusChange') saveUnsaved();
      setTimeout(() => { if (!document.activeElement?.closest('#extraKeys') && !ed.hasTextFocus()) showKeys(false); }, 150);
    });
    /* Ctrl+wheel / pinch zoom changes Editor: Font Size, like VS Code with mouseWheelZoom */
    ed.onDidChangeConfiguration(e => {
      if (!e.hasChanged(mon.editor.EditorOption.fontInfo)) return;
      const fs = ed.getOption(mon.editor.EditorOption.fontSize);
      if (G('editor.mouseWheelZoom') && fs !== G('editor.fontSize')) Settings.set('editor.fontSize', Math.round(fs));
    });
    mon.editor.onDidChangeMarkers(() => renderProblems());
    ed.addCommand(mon.KeyMod.chord(mon.KeyMod.CtrlCmd | mon.KeyCode.KeyK, mon.KeyMod.CtrlCmd | mon.KeyCode.KeyT), () => themePicker());
    ed.addCommand(mon.KeyMod.chord(mon.KeyMod.CtrlCmd | mon.KeyCode.KeyK, mon.KeyCode.KeyS), () => saveAll());
    ed.addAction({ id: 'barn.preview', label: 'Open Live Preview', keybindings: [], contextMenuGroupId: 'navigation', run: () => openPreview() });
    ed.addAction({ id: 'barn.askAgent', label: 'Ask Barn Agent About Selection', contextMenuGroupId: 'navigation', run: () => askAgentSelection() });
  }

  function modelOpts(model) {
    model.updateOptions({ tabSize: opt.tabSize, indentSize: opt.tabSize, insertSpaces: G('editor.insertSpaces') });
    if (G('editor.detectIndentation')) model.detectIndentation(G('editor.insertSpaces'), opt.tabSize);
  }
  function modelFor(r) {
    if (r.model && !r.model.isDisposed()) return r.model;
    const uri = mon.Uri.parse('file:///' + r.path.split('/').map(encodeURIComponent).join('/'));
    mon.editor.getModel(uri)?.dispose();
    r.model = mon.editor.createModel(r.text || '', langOf(r.path), uri);
    modelOpts(r.model);
    r.model.onDidChangeContent(() => {
      r.text = r.model.getValue();
      edited(r);
      changed(r.path);
    });
    return r.model;
  }

  function addTab(kind, path, focus = true) {
    const id = kind + ':' + path;
    if (!tabs.find(t => t.id === id)) {
      const i = tabs.findIndex(t => t.id === activeTab);
      tabs.splice(i < 0 ? tabs.length : i + 1, 0, { id, kind, path });
    }
    if (focus) activate(id); else renderTabs();
    return id;
  }

  async function openFile(path, line, col, len) {
    let r = F.get(path);
    if (!r) return toast('File not found: ' + path, 'err');
    if (r.stub) {
      if (!P.gh) return toast('This file was not downloaded', 'err');
      status('Downloading ' + path + '…');
      try { const n = { ...(await GH.fetchStub(P.gh, r)), pid: P.id }; F.set(path, n); await Store.put('files', n); r = n; }
      catch (e) { status(''); return toast(e.message, 'err'); }
      status('');
    }
    const kind = r.binary ? 'media' : 'file';
    addTab(kind, path);
    if (line && ed && kind === 'file') {
      ed.revealLineInCenter(line);
      ed.setSelection(new mon.Range(line, col || 1, line, (col || 1) + (len || 0)));
      ed.focus();
    }
  }

  function activate(id) {
    const t = tabs.find(x => x.id === id);
    if (!t) return showStartEditor();
    const prev = tabs.find(x => x.id === activeTab);
    if (prev?.kind === 'file' && ed) viewStates.set(prev.path, ed.saveViewState());
    if (prev && prev.id !== id && G('files.autoSave') === 'onFocusChange') saveUnsaved();
    activeTab = id;
    $('#welcome').hidden = true;
    const xt = t.kind === 'ext' ? extTabs.get(t.id) : null;
    $('#monacoHost').hidden = t.kind !== 'file' && t.kind !== 'json' && !xt?.model;
    $('#extHostArea').hidden = !xt?.frame;
    $$('#extHostArea iframe').forEach(f => f.hidden = f !== xt?.frame);
    $('#diffHost').hidden = t.kind !== 'diff';
    $('#mediaHost').hidden = t.kind !== 'media';
    $('#settingsHost').hidden = t.kind !== 'settings';
    const r = F.get(t.path);
    if (t.kind === 'ext') {
      if (xt?.model && ed) { ed.setModel(xt.model); $('#sbLang').textContent = langName(xt.model.getLanguageId()); } else { ed?.setModel(null); $('#sbLang').textContent = 'Extension'; }
    } else if (t.kind === 'settings') {
      if (!SettingsUI.mounted) SettingsUI.mount($('#settingsHost'), { openJson: openSettingsJson, testGitHub });
      else SettingsUI.render(true);
      $('#sbLang').textContent = 'Settings';
    } else if (t.kind === 'json') {
      if (mon) { ed.setModel(settingsModel()); $('#sbLang').textContent = 'JSON with Comments'; if (!isTouch()) ed.focus(); }
      else { $('#monacoHost').hidden = true; $('#mediaHost').hidden = false; $('#mediaHost').innerHTML = '<div class="info">settings.json needs the full editor. Use the Settings editor instead.</div>'; }
    } else if (t.kind === 'file') {
      if (mon) {
        ed.setModel(modelFor(r));
        const vs = viewStates.get(t.path); if (vs) ed.restoreViewState(vs);
        $('#sbLang').textContent = langName(langOf(t.path));
        $('#sbIndent').textContent = 'Spaces: ' + r.model.getOptions().tabSize;
        if (!isTouch()) ed.focus();
      } else { $('#basicEd').value = r?.text || ''; $('#sbLang').textContent = langName(langOf(t.path)); }
    } else if (t.kind === 'diff') showDiff(t.path);
    else if (t.kind === 'media') showMedia(r);
    if (t.kind === 'file' || t.kind === 'media' || t.kind === 'diff') {
      selPath = t.path;
      if (G('explorer.autoReveal') && t.kind !== 'diff') { let d = dirName(t.path), ch = false; while (d) { if (!expanded.has(d)) { expanded.add(d); ch = true; } d = dirName(d); } if (ch) saveExpanded(); }
    }
    renderTabs(); renderCrumbs(t); renderTree(); outline();
    if (G('explorer.autoReveal')) $('#tree .row.sel')?.scrollIntoView({ block: 'nearest' });
    if (P) { P.tabs = tabs.filter(x => x.kind === 'file').map(x => x.path); P.active = t.kind === 'file' ? t.path : P.active; saveProjectSoon(); }
  }
  /* tabs that belong to extensions: pages (webviews) and documents that aren't project files */
  const extTabs = new Map();
  function addExtTab(k, def) { const id = 'ext:' + k; if (def) extTabs.set(id, def); if (!extTabs.has(id)) return; addTab('ext', k); }
  function titleExtTab(k, title) { const d = extTabs.get('ext:' + k); if (d) { d.title = title; renderTabs(); } }
  function dropTab(id) { const j = tabs.findIndex(t => t.id === id); extTabs.delete(id); if (j < 0) return; tabs.splice(j, 1); if (activeTab === id) { const n = tabs[j] || tabs[j - 1]; n ? activate(n.id) : showStartEditor(); } else renderTabs(); }
  const langName = id => (mon?.languages.getLanguages().find(l => l.id === id)?.aliases?.[0]) || (id === 'plaintext' ? 'Plain Text' : id);

  function showMedia(r) {
    const host = $('#mediaHost');
    const e = extOf(r.path);
    if (IMAGE_EXT.has(e) && r.b64) host.innerHTML = `<img alt="${esc(r.path)}" src="data:${mimeOf(r.path)};base64,${r.b64}">`;
    else if (/^(mp3|wav|ogg)$/.test(e) && r.b64) host.innerHTML = `<audio controls src="data:${mimeOf(r.path)};base64,${r.b64}"></audio>`;
    else if (/^(mp4|webm)$/.test(e) && r.b64 && r.b64.length < 3e7) host.innerHTML = `<video controls style="max-width:100%" src="data:${mimeOf(r.path)};base64,${r.b64}"></video>`;
    else host.innerHTML = `<div class="info"><i class="codicon codicon-file-binary" style="font-size:40px"></i><p>${esc(baseName(r.path))}<br>Binary file · ${fmtBytes(r.size || 0)}</p><button class="btn" data-dl="${esc(r.path)}">Download</button></div>`;
  }
  const fmtBytes = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';

  function showDiff(path) {
    if (!mon) { $('#diffHost').innerHTML = '<p class="muted" style="padding:20px">Diff view needs the full editor (online).</p>'; return; }
    const r = F.get(path);
    if (!diffEd) diffEd = mon.editor.createDiffEditor($('#diffHost'), { ...diffOptions(), automaticLayout: true, readOnly: false, originalEditable: false });
    const orig = mon.editor.createModel(r ? (r.orig || '') : '(deleted)', langOf(path));
    const old = diffEd.getModel();
    diffEd.setModel({ original: orig, modified: r ? modelFor(r) : mon.editor.createModel('', langOf(path)) });
    old?.original?.dispose();
  }
  const diffOptions = () => ({ ...Settings.editorOptions(), minimap: { enabled: false }, renderSideBySide: G('diffEditor.renderSideBySide') && innerWidth > 900, ignoreTrimWhitespace: G('diffEditor.ignoreTrimWhitespace') });
  function openDiff(path) { if (!F.has(path) && !P.deleted[path]) return; addTab('diff', path); }

  function renderTabs() {
    $('#tabs').innerHTML = tabs.map(t => {
      const xt = extTabs.get(t.id), special = t.kind === 'settings' || t.kind === 'json' || !!xt;
      const r = special ? null : F.get(t.path);
      const label = xt ? xt.title : t.kind === 'settings' ? 'Settings' : baseName(t.path) + (t.kind === 'diff' ? ' (Working Tree)' : '');
      const icon = xt ? `<i class="codicon codicon-${xt.icon} ficon" style="color:var(--ink2)"></i>` : t.kind === 'settings' ? '<i class="codicon codicon-settings-gear ficon" style="color:var(--ink2)"></i>'
        : t.kind === 'json' ? '<span class="ficon" style="color:#cbcb41">{ }</span>'
        : t.kind === 'diff' ? '<i class="codicon codicon-diff ficon" style="color:var(--yellow)"></i>' : fileIcon(t.path);
      const st = special ? '' : r ? (G('explorer.decorations.colors') ? statusOf(r) : '') : 'D';
      return `<div class="tab${t.id === activeTab ? ' active' : ''}${r?.unsaved ? ' dirty' : ''}" data-id="${esc(t.id)}" title="${esc(xt ? xt.title : t.kind === 'settings' ? 'Settings' : t.kind === 'json' ? 'User settings (settings.json)' : t.path)}">${icon}<span class="tl ${st ? 'st-' + st : ''}">${esc(label)}</span><span class="x" data-x="${esc(t.id)}"><i class="codicon codicon-close"></i></span></div>`;
    }).join('');
    const a = $('#tabs .tab.active'); a?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function renderCrumbs(t) {
    if (t.kind === 'ext') { $('#crumbs').innerHTML = `<span>${esc(extTabs.get(t.id)?.title || '')}</span>`; return; }
    if (t.kind === 'settings') { $('#crumbs').innerHTML = '<span><i class="codicon codicon-settings-gear"></i> Settings</span><i class="codicon codicon-chevron-right sep"></i><span>User</span>'; return; }
    if (t.kind === 'json') { $('#crumbs').innerHTML = '<span>User</span><i class="codicon codicon-chevron-right sep"></i><span><span class="ficon" style="color:#cbcb41">{ }</span> settings.json</span>'; return; }
    const parts = t.path.split('/');
    $('#crumbs').innerHTML = parts.map((s, i) => `<span>${i === parts.length - 1 ? fileIcon(t.path) + ' ' : ''}${esc(s)}</span>`).join('<i class="codicon codicon-chevron-right sep"></i>');
  }
  async function closeTab(id, force = false) {
    const i = tabs.findIndex(t => t.id === id);
    if (i < 0) return;
    const t = tabs[i];
    if (t.kind === 'ext') { const d = extTabs.get(id); dropTab(id); d?.close?.(); return; }
    const r = t.kind === 'file' ? F.get(t.path) : null;
    if (!force && r?.unsaved && !tabs.some(x => x !== t && x.kind === 'file' && x.path === t.path)) {
      const ans = await dialog({ title: `Do you want to save the changes you made to ${baseName(t.path)}?`, text: 'Your changes will be lost if you don\'t save them.',
        buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Don\'t Save', value: 'discard' }, { label: 'Save', value: 'save', primary: true }] });
      if (!ans || ans.btn === 'cancel') return;
      if (ans.btn === 'save') await saveRec(r, true);
      else {
        const saved = await Store.get('files', [P.id, r.path]);
        r.unsaved = false; dropDraft(r.path);
        if (saved && r.model) { r.model.setValue(saved.text || ''); r.unsaved = false; }
        if (saved) r.text = saved.text;
        clearTimeout(autoTimers.get(r.path));
        changed(r.path);
      }
    }
    const j = tabs.indexOf(t);
    if (j < 0) return;
    tabs.splice(j, 1);
    if (t.kind === 'file') viewStates.delete(t.path);
    if (activeTab === id) { const n = tabs[j] || tabs[j - 1]; n ? activate(n.id) : showStartEditor(); }
    else renderTabs();
    if (P) { P.tabs = tabs.filter(x => x.kind === 'file').map(x => x.path); saveProjectSoon(); }
  }
  function closeTabsFor(path) { tabs.filter(t => t.path === path && t.kind !== 'settings' && t.kind !== 'json').forEach(t => closeTab(t.id, true)); }

  /* ---- Settings editor + settings.json ---- */
  function openSettings(section) {
    const q = { agent: '@id:anthropic barnAgent', github: '@id:github', json: '' }[section] ?? (section || '');
    addTab('settings', 'Settings');
    SettingsUI.search(q);
    if (innerWidth <= 900) toggleSidebar(false);
  }
  let settingsModelRef = null, suppressJson = false, jsonTimer;
  function settingsModel() {
    if (settingsModelRef && !settingsModelRef.isDisposed()) return settingsModelRef;
    settingsModelRef = mon.editor.createModel(Settings.json(), 'json', mon.Uri.parse('inmemory://barn/settings.json'));
    settingsModelRef.updateOptions({ tabSize: 2, insertSpaces: true });
    settingsModelRef.onDidChangeContent(() => {
      if (suppressJson) return;
      clearTimeout(jsonTimer);
      jsonTimer = setTimeout(() => {
        let obj;
        try { obj = Settings.parseJsonc(settingsModelRef.getValue()); }
        catch (e) { status('settings.json has a syntax error — not applied yet'); return; }
        applyingFromJson = true;
        const errs = Settings.replace(obj);
        applyingFromJson = false;
        status(errs.length ? 'settings.json: ' + errs[0] : 'Settings applied');
        if (!errs.length) setTimeout(() => status(''), 1500);
      }, 450);
    });
    return settingsModelRef;
  }
  function openSettingsJson() {
    if (!mon) return toast('settings.json needs the full editor (internet the first time)', 'err');
    addTab('json', SETTINGS_PATH);
  }
  async function testGitHub() {
    if (!GH.token()) return toast('Paste a GitHub token first', 'err');
    try { const u = await GH.user(); toast('GitHub token works — signed in as ' + u.login, 'ok'); setAccount(u.login); }
    catch (e) { toast(e.message, 'err', 6000); }
  }

  function showStartEditor() {
    const mode = G('workbench.startupEditor');
    const readme = paths().find(p => /^readme(\.md|\.txt)?$/i.test(p));
    if (mode === 'readme' && readme) return openFile(readme);
    if (mode === 'none') {
      activeTab = null; renderTabs(); $('#crumbs').innerHTML = ''; $('#extHostArea').hidden = true;
      $('#monacoHost').hidden = $('#diffHost').hidden = $('#mediaHost').hidden = $('#settingsHost').hidden = true;
      if (ed) ed.setModel(null);
      $('#welcome').hidden = false;
      $('#welcome').innerHTML = `<div class="empty-ed"><img src="icons/barn.svg" alt=""><p><kbd>Ctrl</kbd>+<kbd>P</kbd> Go to File<br><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> Show All Commands<br><kbd>Ctrl</kbd>+<kbd>,</kbd> Settings</p></div>`;
      return;
    }
    return showWelcome();
  }
  async function showWelcome() {
    activeTab = null; renderTabs();
    $('#crumbs').innerHTML = ''; $('#extHostArea').hidden = true;
    $('#monacoHost').hidden = $('#diffHost').hidden = $('#mediaHost').hidden = $('#settingsHost').hidden = true;
    if (ed) ed.setModel(null);
    const w = $('#welcome'); w.hidden = false;
    const recent = (await listProjects()).slice(0, 6);
    w.innerHTML = `<div class="wl">
      <h1><img src="icons/barn.svg" alt=""><div>Barn IDE<small>Open source code editor for your tablet</small></div></h1>
      <div><h2>Start</h2>
        <a data-cmd="file.newFile"><i class="codicon codicon-new-file"></i>New File…</a>
        <a data-cmd="project.new"><i class="codicon codicon-new-folder"></i>New Project…</a>
        <a data-cmd="project.importFolder"><i class="codicon codicon-folder-opened"></i>Import Folder…</a>
        <a data-cmd="project.importZip"><i class="codicon codicon-file-zip"></i>Import ZIP…</a>
        <a data-cmd="git.clone"><i class="codicon codicon-repo-clone"></i>Import GitHub Repository…</a>
        <h2 style="margin-top:22px">Recent</h2>
        <div class="recent">${recent.map(p => `<a data-open-project="${esc(p.id)}"><i class="codicon codicon-${p.gh ? 'github' : 'folder'}"></i>${esc(p.name)}<span>${p.gh ? esc(p.gh.owner + '/' + p.gh.repo) : 'on this device'}</span></a>`).join('')}</div>
      </div>
      <div><h2>Walkthrough</h2>
        <p class="tip">Open files from the <b>Explorer</b>, then tap <b>Preview</b> in the status bar to see your page live while you type.<br>
        Use <b>Source Control</b> to clone a GitHub repo, then <b>Commit &amp; Push</b> your changes.<br>
        Ask the <b>Barn Agent</b> on the right to build or fix things for you — add your API key in Settings.<br>
        Press <kbd>Ctrl</kbd>+<kbd>P</kbd> to find files and <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> for every command.</p>
        <a data-cmd="settings"><i class="codicon codicon-settings-gear"></i>Settings &amp; accounts</a>
        <a data-cmd="help.keys"><i class="codicon codicon-keyboard"></i>Keyboard shortcuts</a>
      </div></div>`;
  }

  async function saveActive() {
    const t = tabs.find(x => x.id === activeTab);
    if (t?.kind === 'json' || t?.kind === 'settings') { status('Settings are applied as you change them'); setTimeout(() => status(''), 1500); return; }
    if (t?.kind === 'file') await saveRec(F.get(t.path), true);
    await Store.flush();
    status('Saved'); setTimeout(() => status(''), 1500);
  }
  async function saveAll(list = unsavedRecs()) {
    for (const r of list.filter(Boolean)) await saveRec(r, true);
    await Store.flush();
    renderTabs();
    status('Saved'); setTimeout(() => status(''), 1500);
  }

  const activePath = () => { const t = tabs.find(x => x.id === activeTab); return t && t.kind === 'file' ? t.path : ''; };
  const selectionText = () => { if (!ed || !ed.getModel()) return ''; const s = ed.getSelection(); return s && !s.isEmpty() ? ed.getModel().getValueInRange(s) : ''; };

  /* ================= outline (quick symbol scan) ================= */
  function symbols(r) {
    if (!r || r.binary) return [];
    const e = extOf(r.path), out = [];
    const lines = (r.text || '').split('\n');
    const rx = /^(md)$/.test(e) ? [/^(#{1,6})\s+(.+)/] :
      /^(css|scss|less)$/.test(e) ? [/^\s*([^@{}\s][^{]*?)\s*\{/] :
      /^(html|htm)$/.test(e) ? [/<(\w+)[^>]*\bid\s*=\s*["']([^"']+)["']/, /<(h[1-3])[^>]*>([^<]+)/] :
      /^(py|gd)$/.test(e) ? [/^\s*(def|class)\s+(\w+)/] :
      [/^\s*(?:export\s+)?(?:async\s+)?(function)\s*\*?\s*(\w+)/, /^\s*(?:export\s+)?(class)\s+(\w+)/, /^\s*(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>|\w+\s*=>)/, /^\s*(?:public|private|protected|static|\s)*\s*(?:void|int|float|bool|string|var|IEnumerator|[A-Z]\w*)\s+(\w+)\s*\([^;]*$/];
    lines.forEach((l, i) => {
      for (const re of rx) {
        const m = re.exec(l);
        if (m) { out.push({ name: (m[2] || m[1]).trim().slice(0, 60), kind: m[2] ? m[1] : 'fn', line: i + 1 }); break; }
      }
    });
    return out.slice(0, 300);
  }
  function outline() {
    const list = $('#outlineList');
    if (!$('#outline').open) return;
    const syms = symbols(F.get(activePath()));
    list.innerHTML = syms.map(s => `<div class="row" data-line="${s.line}" style="padding-left:14px"><i class="codicon codicon-symbol-${/class/.test(s.kind) ? 'class' : /^#|h\d/.test(s.kind) ? 'key' : /fn|def|function/.test(s.kind) ? 'method' : 'field'}"></i><span class="nm">${esc(s.name)}</span><span class="muted">${s.line}</span></div>`).join('') || '<p class="muted" style="padding:0 18px">No symbols found.</p>';
  }

  /* ================= search ================= */
  let searchTimer;
  function runSearch() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(doSearch, 220);
  }
  function searchRegex() {
    const q = $('#searchQ').value;
    if (!q) return null;
    const w = $('#searchWord').classList.contains('on'), re = $('#searchRe').classList.contains('on');
    const cs = $('#searchCase').classList.contains('on') || (G('search.smartCase') && /[A-Z]/.test(q));
    let src = re ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (w) src = `\\b${src}\\b`;
    return new RegExp(src, cs ? 'g' : 'gi');
  }
  function includeFilter() {
    const inc = $('#searchInc').value.split(',').map(s => s.trim()).filter(Boolean);
    if (!inc.length) return () => true;
    const res = inc.map(g => new RegExp((g.endsWith('/') ? '^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&') : '(^|/)' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '.') + '$')));
    return p => res.some(r => r.test(p));
  }
  function doSearch() {
    const box = $('#searchResults'), info = $('#searchInfo');
    let re;
    try { re = searchRegex(); } catch (e) { info.textContent = 'Invalid regular expression'; box.innerHTML = ''; return; }
    if (!re) { info.textContent = ''; box.innerHTML = ''; return; }
    const inc = includeFilter();
    let total = 0, nfiles = 0;
    const html = [];
    for (const p of paths()) {
      const r = F.get(p);
      if (r.binary || !inc(p) || Settings.excluded(p, ['files.exclude', 'search.exclude'])) continue;
      if (total >= (+G('search.maxResults') || 2000)) break;
      const hits = [];
      (r.text || '').split('\n').forEach((l, i) => {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(l)) && hits.length < 100) {
          hits.push({ line: i + 1, col: m.index + 1, len: m[0].length, l });
          if (!m[0].length) re.lastIndex++;
        }
      });
      if (!hits.length) continue;
      nfiles++; total += hits.length;
      if (html.length > 1500) continue;
      html.push(`<div class="row" data-open="${esc(p)}" style="padding-left:8px"><i class="codicon codicon-chevron-down tw"></i>${fileIcon(p)}<span class="nm"><b>${esc(baseName(p))}</b> <span class="muted">${esc(dirName(p))}</span></span><span class="pill">${hits.length}</span></div>`);
      hits.slice(0, 50).forEach(h => {
        const s = Math.max(0, h.col - 1 - 24);
        const pre = (s ? '…' : '') + h.l.slice(s, h.col - 1), mid = h.l.substr(h.col - 1, h.len), post = h.l.slice(h.col - 1 + h.len, h.col - 1 + h.len + 80);
        html.push(`<div class="row" data-open="${esc(p)}" data-line="${h.line}" data-col="${h.col}" data-len="${h.len}" style="padding-left:40px"><span class="nm">${esc(pre.trimStart())}<span class="match">${esc(mid)}</span>${esc(post)}</span></div>`);
      });
    }
    info.textContent = total ? `${total} result${total > 1 ? 's' : ''} in ${nfiles} file${nfiles > 1 ? 's' : ''}` : 'No results found.';
    box.innerHTML = html.join('');
  }
  async function replaceAll() {
    let re; try { re = searchRegex(); } catch { return; }
    if (!re) return;
    const inc = includeFilter(), rep = $('#searchR').value;
    const hit = paths().filter(p => { const r = F.get(p); re.lastIndex = 0; return !r.binary && inc(p) && re.test(r.text || ''); });
    if (!hit.length) return;
    if (!await confirmBox('Replace all?', `Replace every match in ${hit.length} file${hit.length > 1 ? 's' : ''} with "${rep}".`, 'Replace', false)) return;
    hit.forEach(p => { re.lastIndex = 0; setText(p, (F.get(p).text || '').replace(re, rep)); });
    toast(`Replaced in ${hit.length} file${hit.length > 1 ? 's' : ''}`, 'ok');
    runSearch();
  }

  /* ================= source control ================= */
  function updateBranch() {
    $('#sbBranch span').textContent = P?.gh ? P.gh.branch : 'local';
  }
  function renderScm() {
    if (!P) return;
    const top = $('#scmTop'), list = $('#scmList');
    const ch = P.gh ? changes() : [];
    const badge = $('#scmBadge');
    badge.hidden = !ch.length; badge.textContent = ch.length;
    if (!P.gh) {
      top.innerHTML = `<p class="muted">This project lives only on this device. Clone a GitHub repository to edit it here and push your changes back, or link this project to an existing repository.</p>
        <button class="btn primary block" data-cmd="git.clone"><i class="codicon codicon-repo-clone"></i>Clone Repository</button>
        <button class="btn block" data-cmd="git.link"><i class="codicon codicon-link"></i>Link to a GitHub Repository</button>
        <p class="muted" style="margin-top:8px">GitHub needs a personal access token for private repos and for pushing. Add one in <a class="linkbtn" style="display:inline" data-cmd="settings">Settings</a>.</p>`;
      list.innerHTML = '';
      return;
    }
    const msg = $('#scmMsg')?.value || '';
    top.innerHTML = `<div class="muted" style="display:flex;align-items:center;gap:6px"><i class="codicon codicon-github"></i><span style="flex:1;overflow:hidden;text-overflow:ellipsis">${esc(P.gh.owner)}/${esc(P.gh.repo)}</span>
        <button class="linkbtn" data-cmd="git.branch" style="padding:0"><i class="codicon codicon-git-branch"></i>${esc(P.gh.branch)}</button></div>
      <textarea id="scmMsg" rows="2" placeholder="Message (Ctrl+Enter to commit on '${esc(P.gh.branch)}')">${esc(msg)}</textarea>
      <button class="btn primary block" data-cmd="git.commit" ${ch.length ? '' : 'disabled'}><i class="codicon codicon-check"></i>Commit &amp; Push</button>
      <div style="display:flex;gap:6px"><button class="btn" style="flex:1" data-cmd="git.pull"><i class="codicon codicon-arrow-down"></i>Pull</button><button class="btn" style="flex:1" data-cmd="git.log"><i class="codicon codicon-history"></i>History</button></div>`;
    list.innerHTML = ch.length ? `<div class="tree-head" style="padding-left:12px">Changes <span class="pill" style="margin-left:6px">${ch.length}</span></div>` +
      ch.map(c => `<div class="row" data-diff="${esc(c.path)}" style="padding-left:16px">${fileIcon(c.path)}<span class="nm ${c.status === 'D' ? '' : 'st-' + c.status}" ${c.status === 'D' ? 'style="text-decoration:line-through"' : ''}>${esc(baseName(c.path))} <span class="muted" style="font-size:11px">${esc(dirName(c.path))}</span></span>
        <span class="ra"><button data-discard="${esc(c.path)}" title="Discard changes"><i class="codicon codicon-discard"></i></button>${c.status !== 'D' ? `<button data-openf="${esc(c.path)}" title="Open file"><i class="codicon codicon-go-to-file"></i></button>` : ''}</span>
        <span class="st st-${c.status}">${c.status === 'A' ? 'U' : c.status}</span></div>`).join('')
      : '<p class="muted" style="padding:0 18px">No changes. Edits you make show up here.</p>';
  }
  function bindScm() {
    $('#scmList').addEventListener('click', async e => {
      const d = e.target.closest('[data-discard]');
      if (d) { e.stopPropagation(); if (await confirmBox('Discard changes?', `Undo every change to ${d.dataset.discard} since the last pull.`, 'Discard')) discard(d.dataset.discard); return; }
      const o = e.target.closest('[data-openf]');
      if (o) { e.stopPropagation(); return openFile(o.dataset.openf); }
      const r = e.target.closest('[data-diff]');
      if (r) openDiff(r.dataset.diff);
    });
    $('#scmTop').addEventListener('keydown', e => { if (e.target.id === 'scmMsg' && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); cmd('git.commit'); } });
  }

  function progressDialog(title) {
    closeOverlay();
    overlay(true);
    const d = document.createElement('div');
    d.className = 'dialog';
    d.innerHTML = `<h2>${esc(title)}</h2><p class="pm muted">Starting…</p><div class="progress"><i></i></div>`;
    document.body.appendChild(d);
    return {
      set(n, total, text) { $('.pm', d).textContent = text; $('.progress i', d).style.width = (total ? Math.round(n / total * 100) : 0) + '%'; },
      close() { d.remove(); $('#overlay').hidden = true; overlayClose = null; }
    };
  }

  async function cloneDialog(prefill = '') {
    const r = await dialog({
      title: 'Import GitHub repository', text: 'Downloads the repo into a new project on this tablet. Public repos need no GitHub token; private repos and pushing do (Settings > Accounts).',
      fields: [{ id: 'repo', label: 'Repository', value: prefill || '', placeholder: 'owner/repo or https://github.com/owner/repo' },
        { id: 'branch', label: 'Branch (blank for the default)', placeholder: 'main' },
        { id: 'bin', type: 'check', label: 'Download images and other binary files', value: G('git.cloneBinaries') }],
      buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Import', value: 'ok', primary: true }]
    });
    if (!r || r.btn !== 'ok' || !r.v.repo.trim()) return;
    const pd = progressDialog('Importing ' + r.v.repo.trim());
    try {
      const res = await GH.clone(r.v.repo, r.v.branch.trim(), { binaries: r.v.bin, maxBytes: (+G('git.maxFileSize') || 1.5) * 1048576, onProgress: (n, t, p) => pd.set(n, t, `${n} / ${t}  ${p}`) });
      pd.set(1, 1, 'Saving…');
      const proj = await createProject(res.name, res.files, res.gh);
      pd.close();
      await openProject(proj.id);
      toast(`Imported ${res.gh.owner}/${res.gh.repo} — ${res.files.length} files${res.skipped ? `, ${res.skipped} large files left on GitHub until opened` : ''}`, 'ok', 6000);
      if (res.truncated) toast('This repo is very large; GitHub returned only part of the file list.', 'err', 7000);
    } catch (e) { pd.close(); toast(e.message, 'err', 7000); }
  }

  async function linkRepo() {
    const r = await dialog({ title: 'Link to GitHub repository', text: 'Your local files are compared with the repo, so Commit & Push sends only what differs.',
      fields: [{ id: 'repo', label: 'Repository', placeholder: 'owner/repo' }, { id: 'branch', label: 'Branch (blank for the default)' }],
      buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Link', value: 'ok', primary: true }] });
    if (!r || r.btn !== 'ok') return;
    const pd = progressDialog('Linking…');
    try {
      const { owner, repo } = GH.parse(r.v.repo);
      const info = await GH.api(`/repos/${owner}/${repo}`);
      const branch = r.v.branch.trim() || info.default_branch;
      const ref = await GH.api(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
      const cm = await GH.api(`/repos/${owner}/${repo}/git/commits/${ref.object.sha}`);
      const tree = await GH.api(`/repos/${owner}/${repo}/git/trees/${cm.tree.sha}?recursive=1`);
      const remote = new Map(tree.tree.filter(t => t.type === 'blob').map(t => [t.path, t]));
      const local = paths().filter(p => remote.has(p));
      let n = 0;
      for (const p of local) {
        const t = remote.get(p), rec = F.get(p);
        pd.set(++n, local.length, p);
        if (rec.binary) { rec.origSha = t.sha; continue; }
        const b = await GH.api(`/repos/${owner}/${repo}/git/blobs/${t.sha}`);
        try { rec.orig = new TextDecoder().decode(b64ToBytes(b.content)); rec.sha = t.sha; } catch {}
        persist(rec);
      }
      P.gh = { owner, repo, branch, commit: ref.object.sha, tree: cm.tree.sha, url: info.html_url };
      await saveProject(); await Store.flush();
      pd.close();
      renderScm(); renderTree(); updateBranch();
      toast('Linked to ' + owner + '/' + repo, 'ok');
    } catch (e) { pd.close(); toast(e.message, 'err', 7000); }
  }

  async function gitCommit(message) {
    if (!P.gh) return toast('Link this project to GitHub first (Source Control)', 'err');
    if (!GH.token()) { toast('Add a GitHub token in Settings to push', 'err'); return openSettings('github'); }
    await saveAll();
    const ch = changes();
    if (!ch.length) return toast('Nothing to commit');
    message = (message ?? $('#scmMsg')?.value ?? '').trim();
    if (G('git.confirmPush') && message && !await confirmBox('Commit & Push?', `Push ${ch.length} change${ch.length > 1 ? 's' : ''} to ${P.gh.owner}/${P.gh.repo} on ${P.gh.branch}.`, 'Commit & Push', false)) return;
    if (!message) {
      message = await ask('Commit message', `Committing ${ch.length} change${ch.length > 1 ? 's' : ''} to ${P.gh.branch}`, '', 'What did you change?');
      if (!message) return;
    }
    const pd = progressDialog(`Pushing ${ch.length} change${ch.length > 1 ? 's' : ''} to ${P.gh.branch}`);
    pd.set(1, 3, 'Uploading files…');
    try {
      const res = await GH.commit(P.gh, ch, message);
      ch.forEach(c => {
        const r = F.get(c.path);
        if (!r) return;
        if (r.binary) { r.sha = r.origSha = res.shas[c.path]; }
        else { r.orig = r.text; r.sha = res.shas[c.path]; }
        Store.queue(r);
      });
      P.deleted = {};
      P.gh.commit = res.commit; P.gh.tree = res.tree;
      await saveProject(); await Store.flush();
      pd.close();
      if ($('#scmMsg')) $('#scmMsg').value = '';
      renderScm(); renderTree(); renderTabs();
      toast(`Pushed to ${P.gh.branch} · ${res.commit.slice(0, 7)}`, 'ok', 5000);
      Terminal.print(`[${P.gh.branch} ${res.commit.slice(0, 7)}] ${message}\n ${ch.length} file${ch.length > 1 ? 's' : ''} changed — pushed to github.com/${P.gh.owner}/${P.gh.repo}`, 'ok');
    } catch (e) { pd.close(); toast(e.message, 'err', 8000); Terminal.print(e.message, 'e'); }
  }

  async function gitPull() {
    if (!P.gh) return toast('This project is not linked to GitHub', 'err');
    await saveAll();
    const pd = progressDialog('Pulling from ' + P.gh.branch);
    try {
      const res = await GH.pull(P.gh, F, (n, t, p) => pd.set(n, t, p));
      pd.close();
      if (res.upToDate) { toast('Already up to date', 'ok'); Terminal.print('Already up to date.', 'dim'); return; }
      for (const rec of res.fetched) {
        const old = F.get(rec.path);
        const n = { ...rec, pid: P.id };
        if (old?.model && !n.binary) { F.set(rec.path, Object.assign(old, { orig: n.text, sha: n.sha })); setText(rec.path, n.text); }
        else { F.set(rec.path, n); old?.model?.dispose(); }
        await Store.put('files', strip(F.get(rec.path)));
      }
      for (const p of res.removals) { closeTabsFor(p); F.get(p)?.model?.dispose(); F.delete(p); await Store.del('files', [P.id, p]); }
      P.gh.commit = res.head.commit; P.gh.tree = res.head.tree;
      await saveProject();
      renderTree(); renderScm(); renderTabs(); IDE.emit('project');
      const msg = `Pulled ${res.fetched.length} updated, ${res.removals.length} removed${res.conflicts.length ? `; kept your version of ${res.conflicts.length} file${res.conflicts.length > 1 ? 's' : ''} you also changed` : ''}`;
      toast(msg, res.conflicts.length ? '' : 'ok', 6000);
      Terminal.print(msg + (res.conflicts.length ? '\n  ' + res.conflicts.join('\n  ') : ''), res.conflicts.length ? 'w' : 'ok');
    } catch (e) { pd.close(); toast(e.message, 'err', 7000); }
  }
  async function gitLog() {
    if (!P.gh) return toast('This project is not linked to GitHub', 'err');
    try {
      const log = await GH.log(P.gh);
      const lines = log.map(c => `${c.sha.slice(0, 7)}  ${(c.commit.author?.date || '').slice(0, 10)}  ${c.commit.message.split('\n')[0]}  — ${c.commit.author?.name || ''}`);
      Terminal.print(lines.join('\n'));
      showPanel('terminal');
    } catch (e) { toast(e.message, 'err'); }
  }
  async function switchBranch() {
    if (!P.gh) return;
    try {
      const bs = await GH.branches(P.gh);
      menu($('#sbBranch'), bs.map(b => ({ label: b, check: b === P.gh.branch, run: async () => {
        if (b === P.gh.branch) return;
        if (changes().length) return toast('Commit or discard your changes before switching branches', 'err');
        if (await confirmBox('Switch to ' + b + '?', 'This clones that branch as a new project on this tablet.', 'Clone branch', false)) {
          const pd = progressDialog('Cloning ' + b);
          try { const res = await GH.clone(P.gh.owner + '/' + P.gh.repo, b, { onProgress: (n, t, p) => pd.set(n, t, p) }); const pr = await createProject(res.name + ' (' + b + ')', res.files, res.gh); pd.close(); openProject(pr.id); }
          catch (e) { pd.close(); toast(e.message, 'err'); }
        }
      } })), { x: innerWidth / 2 - 120, y: 80 });
    } catch (e) { toast(e.message, 'err'); }
  }

  /* ================= preview & run ================= */
  const previewOpen = () => !$('#previewPane').hidden;
  function pickHtml(p) {
    if (p && F.has(p)) return p;
    const a = activePath();
    if (/\.html?$/i.test(a)) return a;
    if (previewPath && F.has(previewPath)) return previewPath;
    if (F.has('index.html')) return 'index.html';
    return paths().find(x => /\.html?$/i.test(x)) || '';
  }
  async function openPreview(p) {
    const target = pickHtml(p);
    if (!target) return toast('Add an .html file to preview', 'err');
    previewPath = target;
    $('#previewPane').hidden = false; $('#previewResizer').hidden = false;
    $('#pvPath').value = target;
    const dev = { phone: '390', tablet: '820', desktop: '1280' }[G('livePreview.defaultDevice')] || '';
    if (!$('#pvPane-init')) { $('#pvDevice').value = dev; $('#pvFrame').style.width = dev ? dev + 'px' : '100%'; $('#pvFrame').style.flex = 'none'; const m = document.createElement('i'); m.id = 'pvPane-init'; m.hidden = true; $('#previewPane').appendChild(m); }
    await reloadPreview();
  }
  async function reloadPreview() {
    if (!previewPath) return;
    await Store.flush();
    const fr = $('#pvFrame');
    consoleLines.push('— preview reloaded: ' + previewPath);
    if (Preview.swReady) fr.src = Preview.url(P.id, previewPath) + '?barn=' + Date.now();
    else fr.src = Preview.blobSite(F, previewPath);
  }
  let pvTimer;
  function reloadPreviewSoon() { clearTimeout(pvTimer); pvTimer = setTimeout(reloadPreview, Math.max(0, +G('livePreview.refreshDelay') || 0) + 100); }
  function closePreview() { $('#previewPane').hidden = true; $('#previewResizer').hidden = true; $('#pvFrame').src = 'about:blank'; }
  function popoutPreview() {
    if (LiveServer.available) return LiveServer.start(previewPath || undefined);
    if (ANDROID) return toast('Pop-out windows aren\'t available in the app — use the Phone/Tablet/Desktop size menu instead');
    if (!previewPath) return openPreview();
    if (!Preview.swReady) return toast('Pop-out needs the app installed or opened from your website', 'err');
    Store.flush().then(() => window.open(Preview.url(P.id, previewPath), '_blank'));
  }
  function renderRun() {
    const htmls = paths().filter(p => /\.html?$/i.test(p)), jss = paths().filter(p => /\.m?js$/i.test(p));
    $('#runView').innerHTML = `<button class="btn primary block" data-cmd="preview.open"><i class="codicon codicon-play"></i>Open Live Preview</button>
      <p class="muted">The preview reloads by itself a moment after you stop typing.</p>
      <div class="tree-head">HTML pages</div>${htmls.map(p => `<div class="row" data-pv="${esc(p)}" style="padding-left:8px">${fileIcon(p)}<span class="nm">${esc(p)}</span><i class="codicon codicon-play"></i></div>`).join('') || '<p class="muted">No HTML files yet.</p>'}
      <div class="tree-head" style="margin-top:8px">Scripts</div>${jss.slice(0, 40).map(p => `<div class="row" data-runjs="${esc(p)}" style="padding-left:8px">${fileIcon(p)}<span class="nm">${esc(p)}</span><i class="codicon codicon-debug-start"></i></div>`).join('') || '<p class="muted">No scripts yet.</p>'}
      <p class="muted" style="margin-top:8px">Scripts run in a sandboxed page; their output appears in the Console panel.</p>`;
  }
  function runJs(path, code) {
    const src = code ?? F.get(path)?.text;
    if (src == null) return toast('Nothing to run', 'err');
    showPanel('console');
    consoleLines.push('— running ' + (path || 'selection'));
    printConsole('info', ['▶ ' + (path || 'selection')]);
    let fr = $('#runFrame');
    if (!fr) { fr = document.createElement('iframe'); fr.id = 'runFrame'; fr.hidden = true; fr.setAttribute('sandbox', 'allow-scripts'); document.body.appendChild(fr); }
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script>${src.replace(/<\/script/gi, '<\\/script')}<\/script></body></html>`;
    fr.src = URL.createObjectURL(new Blob([Preview.inject(html)], { type: 'text/html' }));
  }

  /* ================= bottom panel ================= */
  function showPanel(tab, toggle) {
    const panel = $('#panel');
    const cur = $('.panel-tabs [data-ptab].active')?.dataset.ptab;
    if (toggle && !panel.classList.contains('closed') && cur === tab) return togglePanel(false);
    togglePanel(true);
    $$('.panel-tabs [data-ptab]').forEach(b => b.classList.toggle('active', b.dataset.ptab === tab));
    $$('.ptab').forEach(p => p.hidden = p.dataset.ptab !== tab);
    const inp = { terminal: '#termIn', console: '#consoleIn' }[tab];
    if (inp && !isTouch()) setTimeout(() => $(inp).focus(), 20);
  }
  function togglePanel(force) {
    const open = force ?? $('#panel').classList.contains('closed');
    $('#panel').classList.toggle('closed', !open);
    $('#panelResizer').classList.toggle('closed', !open);
    SS('panelOpen', open ? '1' : '0');
  }
  function printConsole(level, args) {
    const out = $('#consoleOut');
    const line = args.join(' ');
    consoleLines.push(`[${level}] ${line}`);
    if (consoleLines.length > 500) consoleLines = consoleLines.slice(-400);
    if (level === 'nav') { $('#pvPath').value = decodeURIComponent((args[0] || '').split('/__preview__/')[1]?.split('/').slice(1).join('/') || previewPath); return; }
    const d = document.createElement('div');
    d.className = level === 'error' ? 'e' : level === 'warn' ? 'w' : level === 'info' ? 'cmd' : '';
    d.textContent = line;
    out.appendChild(d);
    while (out.childNodes.length > 800) out.firstChild.remove();
    out.scrollTop = out.scrollHeight;
    if (level === 'error') { const b = $('[data-ptab=console]'); if (!b.classList.contains('active')) b.innerHTML = 'Console <b class="pill" style="background:var(--red);color:#fff">!</b>'; }
  }
  function renderProblems() {
    if (!mon) return;
    const ms = mon.editor.getModelMarkers({});
    const err = ms.filter(m => m.severity === 8).length, warn = ms.filter(m => m.severity === 4).length;
    $('#sbErr').textContent = err; $('#sbWarn').textContent = warn;
    $('#probCount').textContent = err + warn;
    $('#problems').innerHTML = ms.filter(m => m.severity >= 4).slice(0, 300).map(m => {
      const p = decodeURIComponent(m.resource.path.slice(1));
      return `<div class="row" data-open="${esc(p)}" data-line="${m.startLineNumber}" data-col="${m.startColumn}" style="padding-left:14px"><i class="codicon codicon-${m.severity === 8 ? 'error' : 'warning'}" style="color:var(--${m.severity === 8 ? 'red' : 'yellow'})"></i><span class="nm">${esc(m.message)} <span class="muted">${esc(p)} [${m.startLineNumber}, ${m.startColumn}]</span></span></div>`;
    }).join('') || '<p class="muted" style="padding:4px 18px">No problems have been detected in the workspace.</p>';
  }

  /* ================= import / export ================= */
  function pickFiles({ dir = false, accept = '' } = {}) {
    return new Promise(res => {
      const i = document.createElement('input');
      i.type = 'file'; i.multiple = true; if (accept) i.accept = accept;
      if (dir) { i.webkitdirectory = true; i.setAttribute('webkitdirectory', ''); }
      i.onchange = () => res([...i.files]);
      i.addEventListener('cancel', () => res([]));
      i.click();
    });
  }
  async function fileToRecord(path, file) {
    const buf = new Uint8Array(await file.arrayBuffer());
    if (!BINARY_EXT.has(extOf(path))) {
      try { const text = new TextDecoder('utf-8', { fatal: true }).decode(buf); if (!text.includes('\u0000')) return { path, text, binary: false, size: buf.length }; } catch {}
    }
    return { path, binary: true, b64: bytesToB64(buf), size: buf.length };
  }
  async function importFolder() {
    if (ANDROID) return androidImportFolder();
    const files = await pickFiles({ dir: true });
    if (!files.length) return;
    const root = (files[0].webkitRelativePath || '').split('/')[0] || 'Imported';
    const pd = progressDialog('Importing ' + root);
    const recs = [];
    let n = 0;
    for (const f of files) {
      const rel = (f.webkitRelativePath || f.name).split('/').slice(files[0].webkitRelativePath ? 1 : 0).join('/');
      pd.set(++n, files.length, rel);
      if (/(^|\/)(\.git|node_modules)\//.test(rel)) continue;
      recs.push(await fileToRecord(rel, f));
    }
    const p = await createProject(root, recs);
    pd.close();
    openProject(p.id);
    toast(`Imported ${recs.length} files`, 'ok');
  }
  async function importFiles(dir = '') {
    const files = await pickFiles();
    for (const f of files) {
      const path = (dir ? dir + '/' : '') + f.name;
      const r = await fileToRecord(path, f);
      if (F.has(path)) { if (r.binary) { const o = F.get(path); Object.assign(o, { b64: r.b64, size: r.size, sha: null }); Store.put('files', strip(o)); } else setText(path, r.text); }
      else createFile(path, r.text, { open: false, binary: r.binary, b64: r.b64 });
    }
    if (files.length) { renderTree(); changed(''); toast(`Added ${files.length} file${files.length > 1 ? 's' : ''}`, 'ok'); }
  }
  async function importZip() {
    if (!window.JSZip) return toast('ZIP support needs an internet connection the first time', 'err');
    const [file] = await pickFiles({ accept: '.zip' });
    if (!file) return;
    const pd = progressDialog('Importing ' + file.name);
    try {
      const zip = await JSZip.loadAsync(file);
      const ents = Object.values(zip.files).filter(f => !f.dir);
      const tops = new Set(ents.map(f => f.name.split('/')[0]));
      const strip1 = tops.size === 1 && ents.every(f => f.name.includes('/'));
      const recs = [];
      let n = 0;
      for (const f of ents) {
        const path = strip1 ? f.name.split('/').slice(1).join('/') : f.name;
        pd.set(++n, ents.length, path);
        if (!path || /(^|\/)(\.git|node_modules|__MACOSX)\//.test(path)) continue;
        const bytes = await f.async('uint8array');
        recs.push(await fileToRecord(path, new Blob([bytes])));
      }
      const p = await createProject(file.name.replace(/\.zip$/i, '').replace(/-(main|master)$/, ''), recs);
      pd.close();
      openProject(p.id);
      toast(`Imported ${recs.length} files`, 'ok');
    } catch (e) { pd.close(); toast('Could not read the ZIP: ' + e.message, 'err'); }
  }
  function download(name, blob) {
    if (ANDROID) {
      const fr = new FileReader();
      fr.onload = () => BarnAndroid.saveFile(name, blob.type || mimeOf(name), String(fr.result).split(',')[1] || '');
      fr.readAsDataURL(blob);
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function exportZip() {
    if (!window.JSZip) return toast('ZIP support needs an internet connection the first time', 'err');
    await saveAll();
    const zip = new JSZip();
    let skipped = 0;
    for (const [p, r] of F) {
      if (r.stub) { skipped++; continue; }
      r.binary ? zip.file(p, r.b64 || '', { base64: true }) : zip.file(p, r.text || '');
    }
    (P.folders || []).forEach(f => zip.folder(f));
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    download(P.name.replace(/[^\w.-]+/g, '-') + '.zip', blob);
    if (skipped) toast(`${skipped} large files were not downloaded and are not in the ZIP`, '', 6000);
  }
  function downloadFile(p) {
    const r = F.get(p || activePath());
    if (!r || r.stub) return toast('Open the file first', 'err');
    download(baseName(r.path), r.binary ? new Blob([b64ToBytes(r.b64 || '')], { type: mimeOf(r.path) }) : new Blob([r.model ? r.model.getValue() : r.text], { type: 'text/plain' }));
  }
  function copyText(t) { navigator.clipboard?.writeText(t).then(() => toast('Copied'), () => toast(t)); }

  /* ================= projects menu ================= */
  async function projectMenu(anchor) {
    const list = await listProjects();
    menu(anchor || $('#projectHead'), [
      ...list.slice(0, 12).map(p => ({ label: (p.gh ? '⎇ ' : '') + p.name, check: p.id === P?.id, run: () => openProject(p.id) })),
      '-',
      { label: 'New Project…', run: () => cmd('project.new') },
      { label: 'Import GitHub Repository…', run: () => cloneDialog() },
      { label: 'Import Folder…', run: importFolder },
      { label: 'Import ZIP…', run: importZip },
      '-',
      { label: 'Rename Project…', run: async () => { const n = await ask('Rename project', 'Name', P.name); if (n) { P.name = n; await saveProject(); openProject(P.id); } } },
      { label: 'Export Project as ZIP', run: exportZip },
      { label: 'Delete Project…', run: async () => {
        if (!await confirmBox(`Delete ${P.name}?`, 'This removes the project and its files from this tablet. Anything already pushed stays on GitHub.')) return;
        const id = P.id; await Store.delProject(id);
        const rest = await listProjects();
        P = null;
        if (rest.length) openProject(rest[0].id); else openProject((await sampleProject()).id);
      } }
    ]);
  }

  /* ================= settings ================= */
  function setAccount(login) {
    if (login) SS('ghLogin', login);
    const l = S('ghLogin');
    $('#btnAccount').textContent = l ? l.slice(0, 2).toUpperCase() : 'B';
    $('#btnAccount').title = l ? 'GitHub: ' + l + ' · Settings' : 'Settings and accounts';
  }
  let applyingFromJson = false;
  let uiZ = 1; // UI Scale (window.uiScale) as a factor; screen coordinates are divided by it before they go into CSS
  function applySettings(ids) {
    const all = !ids, has = (...pre) => all || ids.some(id => pre.some(p => id.startsWith(p)));
    const b = document.body, th = theme(), root = document.documentElement.style;
    b.classList.toggle('touch', isTouch());
    b.dataset.theme = th.css;
    themeVars.forEach(k => b.style.removeProperty(k));
    themeVars = th.vars ? Object.keys(th.vars) : [];
    for (const k of themeVars) b.style.setProperty(k, th.vars[k]);
    b.classList.toggle('light', th.css === 'light' || th.css === 'hcl');
    $('meta[name=theme-color]').content = th.bar;
    b.classList.toggle('side-right', G('workbench.sideBar.location') === 'right');
    b.classList.toggle('no-activity', G('workbench.activityBar.location') === 'hidden');
    $('#statusbar').hidden = !G('workbench.statusBar.visible');
    b.dataset.tabs = G('workbench.editor.showTabs');
    b.classList.toggle('wrap-tabs', G('workbench.editor.wrapTabs'));
    b.classList.toggle('no-tab-close', !G('workbench.editor.tabActionCloseVisibility'));
    b.classList.toggle('no-crumbs', !G('breadcrumbs.enabled'));
    const rm = G('workbench.reduceMotion');
    b.classList.toggle('reduce-motion', rm === 'on' || (rm === 'auto' && matchMedia('(prefers-reduced-motion: reduce)').matches));
    const z = Math.min(200, Math.max(50, +G('window.uiScale') || 100)) / 100;
    if (z !== uiZ || all) {
      uiZ = z;
      document.documentElement.style.zoom = z === 1 ? '' : String(z);
      root.setProperty('--z', String(z));
      $$('.menu').forEach(m => m.remove());
      if (mon) requestAnimationFrame(() => { mon.editor.remeasureFonts(); ed?.layout(); diffEd?.layout(); });
    }
    root.setProperty('--term-fs', G('terminal.integrated.fontSize') + 'px');
    root.setProperty('--term-ff', G('terminal.integrated.fontFamily') || G('editor.fontFamily'));
    root.setProperty('--term-lh', String(G('terminal.integrated.lineHeight')));
    root.setProperty('--ind', (+G('workbench.tree.indent') || 14) + 'px');
    $('#tree').dataset.guides = G('workbench.tree.renderIndentGuides');
    if (mon) {
      mon.editor.setTheme(th.mon);
      ed.updateOptions(editorOptions());
      if (has('editor.tabSize', 'editor.insertSpaces', 'editor.detectIndentation')) for (const r of F.values()) if (r.model && !r.model.isDisposed()) modelOpts(r.model);
      diffEd?.updateOptions(diffOptions());
      const m = ed.getModel();
      if (m) $('#sbIndent').textContent = (m.getOptions().insertSpaces ? 'Spaces: ' : 'Tab Size: ') + m.getOptions().tabSize;
    } else {
      const ta = $('#basicEd');
      if (ta) Object.assign(ta.style, { fontSize: opt.fontSize + 'px', fontFamily: G('editor.fontFamily'), tabSize: String(opt.tabSize), whiteSpace: G('editor.wordWrap') === 'off' ? 'pre' : 'pre-wrap' });
    }
    if (has('barn.extraKeys')) { buildKeys(); if (!opt.keys) showKeys(false); }
    if (has('files.autoSave') && G('files.autoSave') === 'afterDelay') unsavedRecs().forEach(edited);
    if (has('explorer.', 'files.exclude', 'workbench.tree')) renderTree();
    if (has('explorer.decorations', 'workbench.editor')) renderTabs();
    if (has('search.', 'files.exclude')) runSearch();
    SettingsUI.sync(ids || []);
    if (settingsModelRef && !settingsModelRef.isDisposed() && !applyingFromJson) {
      const cur = settingsModelRef.getValue();
      let same = false; try { same = JSON.stringify(Settings.parseJsonc(cur)) === JSON.stringify(JSON.parse(Settings.json())); } catch {}
      if (!same) { suppressJson = true; settingsModelRef.pushEditOperations([], [{ range: settingsModelRef.getFullModelRange(), text: Settings.json() }], () => null); suppressJson = false; }
    }
  }


  /* ================= extra keys row ================= */
  const KEYCMD = { '⇥': 'tab', '←': 'cursorLeft', '↓': 'cursorDown', '↑': 'cursorUp', '→': 'cursorRight', '↶': 'undo', '↷': 'redo' };
  let KEYS = [];
  let keysBound = false;
  function buildKeys() {
    const k = $('#extraKeys');
    KEYS = String(G('barn.extraKeysList') || '').split(/\s+/).filter(Boolean).map(l => [l, KEYCMD[l] || l]);
    k.innerHTML = KEYS.map(([l, v], i) => `<button data-k="${i}" aria-label="${esc(v)}">${esc(l)}</button>`).join('');
    if (keysBound) return;
    keysBound = true;
    k.addEventListener('pointerdown', e => e.preventDefault());
    k.addEventListener('click', e => {
      const b = e.target.closest('[data-k]');
      if (!b || !ed) return;
      const v = KEYS[+b.dataset.k][1];
      ed.focus();
      if (Object.values(KEYCMD).includes(v)) ed.trigger('keyboard', v, null);
      else ed.trigger('keyboard', 'type', { text: v });
    });
  }
  function showKeys(on) { $('#extraKeys').hidden = !(on && isTouch() && opt.keys); }

  /* ================= layout ================= */
  function toggleSidebar(force, view) {
    const sb = $('#sidebar');
    const open = force ?? sb.classList.contains('closed');
    sb.classList.toggle('closed', !open);
    $('.resizer[data-resize=sidebar]').hidden = !open;
    $('#btnToggleSide').classList.toggle('on', open);
    SS('sideOpen', open ? '1' : '0');
    if (open) setTimeout(() => IDE.emit('view'), 0);
    if (open && view) showView(view);
    if (!open) $$('#activitybar [data-view]').forEach(b => b.classList.remove('active'));
    else $(`#activitybar [data-view="${S('view') || 'explorer'}"]`)?.classList.add('active');
  }
  function showView(v) {
    $$('#sidebar .view').forEach(s => s.hidden = s.dataset.view !== v);
    $$('#activitybar [data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === v));
    SS('view', v);
    if (v === 'search') setTimeout(() => $('#searchQ').focus(), 20);
    if (v === 'run') renderRun();
    if (v === 'scm') renderScm();
    if (v === 'extensions') Extensions.mount($('#extView'));
    IDE.emit('view');
  }
  function showAgent(force) {
    const a = $('#agentArea');
    const open = force ?? a.classList.contains('closed');
    a.classList.toggle('closed', !open);
    $('#agentResizer').classList.toggle('closed', !open);
    $('#btnToggleAgent').classList.toggle('on', open);
    SS('agentOpen', open ? '1' : '0');
    if (open) setTimeout(() => !isTouch() && $('#agentArea textarea')?.focus(), 30);
  }
  function bindResizers() {
    $$('.resizer').forEach(rz => rz.addEventListener('pointerdown', e => {
      e.preventDefault();
      rz.setPointerCapture(e.pointerId);
      rz.classList.add('drag');
      const kind = rz.dataset.resize, root = document.documentElement;
      const move = ev => {
        if (kind === 'sidebar') { const w = Math.max(170, Math.min(innerWidth * .5, ev.clientX - $('#activitybar').getBoundingClientRect().right)); root.style.setProperty('--side-w', w / uiZ + 'px'); }
        if (kind === 'agent') { const w = Math.max(280, Math.min(innerWidth * .7, innerWidth - ev.clientX)); root.style.setProperty('--agent-w', w / uiZ + 'px'); }
        if (kind === 'panel') { const b = $('#workbench').getBoundingClientRect().bottom; const h = Math.max(90, Math.min(b - 120, b - ev.clientY)); root.style.setProperty('--panel-h', h / uiZ + 'px'); $('#panel').classList.remove('max'); }
        if (kind === 'preview') { const rr = $('#editorRow').getBoundingClientRect(); const w = Math.max(200, Math.min(rr.width - 200, rr.right - ev.clientX)); root.style.setProperty('--pv-w', w / uiZ + 'px'); }
      };
      const up = () => {
        rz.classList.remove('drag');
        rz.removeEventListener('pointermove', move);
        rz.removeEventListener('pointerup', up);
        rz.removeEventListener('pointercancel', up);
        const cs = getComputedStyle(root);
        SS('layout', JSON.stringify({ side: cs.getPropertyValue('--side-w'), agent: cs.getPropertyValue('--agent-w'), panel: cs.getPropertyValue('--panel-h'), pv: cs.getPropertyValue('--pv-w') }));
      };
      rz.addEventListener('pointermove', move);
      rz.addEventListener('pointerup', up);
      rz.addEventListener('pointercancel', up);
    }));
    try { const l = JSON.parse(S('layout') || '{}'); const root = document.documentElement; l.side && root.style.setProperty('--side-w', l.side); l.agent && root.style.setProperty('--agent-w', l.agent); l.panel && root.style.setProperty('--panel-h', l.panel); l.pv && root.style.setProperty('--pv-w', l.pv); } catch {}
  }

  /* ================= command palette ================= */
  function fuzzy(q, s) {
    q = q.toLowerCase(); const t = s.toLowerCase();
    if (!q) return 1;
    const i = t.indexOf(q);
    if (i >= 0) return 1000 - i - t.length * .1;
    let j = 0, score = 0;
    for (const c of q) { const k = t.indexOf(c, j); if (k < 0) return 0; score += k === j ? 5 : 1; j = k + 1; }
    return score;
  }
  function palette(prefix = '') {
    closeOverlay();
    overlay(true);
    const box = document.createElement('div');
    box.className = 'palette';
    box.innerHTML = `<input placeholder="Search files by name (type > for commands, : for a line, @ for symbols)" spellcheck="false" autocomplete="off" autocapitalize="off"><div class="list"></div>`;
    document.body.appendChild(box);
    const inp = $('input', box), list = $('.list', box);
    let items = [], hl = 0;
    const render = () => {
      const v = inp.value;
      if (v.startsWith('>')) {
        const q = v.slice(1).trim();
        items = Object.entries(CMDS).filter(([, c]) => c.label && !c.hidden).map(([id, c]) => ({ id, label: c.label, key: c.key, s: fuzzy(q, c.label) })).concat(ExtRuntime.commands().map(c => ({ ...c, s: fuzzy(q, c.label) }))).filter(x => x.s).sort((a, b) => b.s - a.s).slice(0, 60)
          .map(x => ({ html: `<span>${esc(x.label)}</span>${x.key ? `<kbd class="k">${esc(x.key)}</kbd>` : ''}`, run: x.run || (() => cmd(x.id)) }));
      } else if (v.startsWith(':')) {
        const n = parseInt(v.slice(1)); items = [{ html: n ? `Go to line ${n}` : 'Type a line number', run: () => n && ed && (ed.revealLineInCenter(n), ed.setPosition({ lineNumber: n, column: 1 }), ed.focus()) }];
      } else if (v.startsWith('@')) {
        const q = v.slice(1).trim();
        items = symbols(F.get(activePath())).map(s => ({ ...s, sc: fuzzy(q, s.name) })).filter(s => s.sc).sort((a, b) => q ? b.sc - a.sc : a.line - b.line).slice(0, 80)
          .map(s => ({ html: `<i class="codicon codicon-symbol-method"></i><span>${esc(s.name)}</span><span class="d">${s.line}</span>`, run: () => openFile(activePath(), s.line) }));
      } else {
        const q = v.trim();
        items = visiblePaths().map(p => ({ p, s: Math.max(fuzzy(q, baseName(p)) * 2, fuzzy(q, p)) })).filter(x => x.s).sort((a, b) => b.s - a.s).slice(0, 60)
          .map(x => ({ html: `${fileIcon(x.p)}<span>${esc(baseName(x.p))}</span><span class="d">${esc(dirName(x.p))}</span>`, run: () => openFile(x.p) }));
        if (!q) {
          const recent = tabs.filter(t => t.kind === 'file').map(t => t.path).reverse();
          if (recent.length) items = recent.map(p => ({ html: `${fileIcon(p)}<span>${esc(baseName(p))}</span><span class="d">${esc(dirName(p))} · open</span>`, run: () => openFile(p) })).concat(items.filter((_, i) => i < 40));
        }
      }
      hl = Math.min(hl, Math.max(0, items.length - 1));
      list.innerHTML = items.map((it, i) => `<div class="it${i === hl ? ' hl' : ''}" data-i="${i}">${it.html}</div>`).join('') || '<div class="it muted">No matches</div>';
    };
    const go = i => { const it = items[i]; closeOverlay(); it?.run(); };
    inp.addEventListener('input', () => { hl = 0; render(); });
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { hl = Math.min(items.length - 1, hl + 1); render(); e.preventDefault(); list.children[hl]?.scrollIntoView({ block: 'nearest' }); }
      else if (e.key === 'ArrowUp') { hl = Math.max(0, hl - 1); render(); e.preventDefault(); list.children[hl]?.scrollIntoView({ block: 'nearest' }); }
      else if (e.key === 'Enter') { e.preventDefault(); go(hl); }
      else if (e.key === 'Escape') closeOverlay();
    });
    list.addEventListener('click', e => { const it = e.target.closest('[data-i]'); if (it) go(+it.dataset.i); });
    inp.value = prefix; render(); inp.focus();
  }

  /* ================= commands ================= */
  const CMDS = {
    'file.newFile': { label: 'File: New File…', key: 'Ctrl+N', run: async dir => {
      dir = typeof dir === 'string' ? dir : (selPath && (isDir(selPath) ? selPath : dirName(selPath))) || '';
      const n = await ask('New file', 'File name (use / for folders)', dir ? dir + '/' : '', 'index.html');
      if (n) try { createFile(n); } catch (e) { toast(e.message, 'err'); }
    } },
    'file.newFolder': { label: 'File: New Folder…', run: async dir => {
      dir = typeof dir === 'string' ? dir : (selPath && (isDir(selPath) ? selPath : dirName(selPath))) || '';
      const n = await ask('New folder', 'Folder name', dir ? dir + '/' : '');
      if (n) mkdir(n);
    } },
    'file.save': { label: 'File: Save', key: 'Ctrl+S', run: saveActive },
    'file.saveAll': { label: 'File: Save All', key: 'Ctrl+K S', run: () => saveAll() },
    'file.autoSave': { label: 'File: Toggle Auto Save', run: () => { Settings.set('files.autoSave', opt.autoSave ? 'off' : 'afterDelay'); toast('Auto Save ' + (opt.autoSave ? 'on' : 'off')); } },
    'file.revert': { label: 'File: Revert File', run: async () => { const p = activePath(); const r = F.get(p); if (!r) return; const saved = await Store.get('files', [P.id, p]); if (saved) setText(p, saved.text); r.unsaved = false; renderTabs(); } },
    'file.close': { label: 'View: Close Editor', key: 'Ctrl+W', run: () => activeTab && closeTab(activeTab) },
    'file.closeAll': { label: 'View: Close All Editors', run: async () => { for (const t of [...tabs]) { await closeTab(t.id); if (tabs.includes(t)) return; } } },
    'file.download': { label: 'File: Download Current File', run: () => downloadFile() },
    'file.import': { label: 'File: Import Files…', run: () => importFiles(selPath && isDir(selPath) ? selPath : '') },
    'file.rename': { label: 'File: Rename…', key: 'F2', run: () => selPath && renameDialog(selPath) },
    'file.delete': { label: 'File: Delete', run: () => selPath && deletePath(selPath).catch(e => toast(e.message, 'err')) },
    'project.new': { label: 'Project: New Project…', run: async () => { const n = await ask('New project', 'Project name', '', 'my-site'); if (n) { const p = await createProject(n, [{ path: 'index.html', text: SAMPLE['index.html'].replace('Hello from Barn IDE', n), binary: false }]); openProject(p.id); } } },
    'project.menu': { label: 'Project: Switch Project…', run: () => projectMenu() },
    'project.importFolder': { label: 'Project: Import Folder…', run: importFolder },
    'project.importZip': { label: 'Project: Import ZIP…', run: importZip },
    'project.export': { label: 'Project: Export as ZIP', run: exportZip },
    'explorer.collapse': { label: 'Explorer: Collapse Folders', run: () => { expanded.clear(); saveExpanded(); renderTree(); } },
    'edit.undo': { label: 'Edit: Undo', key: 'Ctrl+Z', run: () => ed?.trigger('menu', 'undo') },
    'edit.redo': { label: 'Edit: Redo', key: 'Ctrl+Y', run: () => ed?.trigger('menu', 'redo') },
    'edit.cut': { label: 'Edit: Cut', key: 'Ctrl+X', run: () => { ed?.focus(); document.execCommand('cut'); } },
    'edit.copy': { label: 'Edit: Copy', key: 'Ctrl+C', run: () => { ed?.focus(); const s = selectionText(); s && copyText(s); } },
    'edit.paste': { label: 'Edit: Paste', key: 'Ctrl+V', run: async () => { try { const t = await navigator.clipboard.readText(); ed?.focus(); ed?.trigger('keyboard', 'type', { text: t }); } catch { toast('Long-press in the editor to paste'); } } },
    'edit.find': { label: 'Edit: Find', key: 'Ctrl+F', run: () => ed?.getAction('actions.find')?.run() },
    'edit.replace': { label: 'Edit: Replace', key: 'Ctrl+H', run: () => ed?.getAction('editor.action.startFindReplaceAction')?.run() },
    'edit.findInFiles': { label: 'Search: Find in Files', key: 'Ctrl+Shift+F', run: () => { toggleSidebar(true, 'search'); const s = selectionText(); if (s && !s.includes('\n')) { $('#searchQ').value = s; runSearch(); } } },
    'edit.comment': { label: 'Edit: Toggle Line Comment', key: 'Ctrl+/', run: () => ed?.getAction('editor.action.commentLine')?.run() },
    'edit.format': { label: 'Edit: Format Document', key: 'Shift+Alt+F', run: () => ed?.getAction('editor.action.formatDocument')?.run() },
    'sel.all': { label: 'Selection: Select All', key: 'Ctrl+A', run: () => { ed?.focus(); ed?.setSelection(ed.getModel().getFullModelRange()); } },
    'sel.expand': { label: 'Selection: Expand Selection', key: 'Shift+Alt+→', run: () => ed?.getAction('editor.action.smartSelect.expand')?.run() },
    'sel.shrink': { label: 'Selection: Shrink Selection', key: 'Shift+Alt+←', run: () => ed?.getAction('editor.action.smartSelect.shrink')?.run() },
    'sel.copyUp': { label: 'Selection: Copy Line Up', key: 'Shift+Alt+↑', run: () => ed?.getAction('editor.action.copyLinesUpAction')?.run() },
    'sel.copyDown': { label: 'Selection: Copy Line Down', key: 'Shift+Alt+↓', run: () => ed?.getAction('editor.action.copyLinesDownAction')?.run() },
    'sel.moveUp': { label: 'Selection: Move Line Up', key: 'Alt+↑', run: () => ed?.getAction('editor.action.moveLinesUpAction')?.run() },
    'sel.moveDown': { label: 'Selection: Move Line Down', key: 'Alt+↓', run: () => ed?.getAction('editor.action.moveLinesDownAction')?.run() },
    'sel.cursorAbove': { label: 'Selection: Add Cursor Above', key: 'Ctrl+Alt+↑', run: () => ed?.getAction('editor.action.insertCursorAbove')?.run() },
    'sel.cursorBelow': { label: 'Selection: Add Cursor Below', key: 'Ctrl+Alt+↓', run: () => ed?.getAction('editor.action.insertCursorBelow')?.run() },
    'sel.allOcc': { label: 'Selection: Select All Occurrences', key: 'Ctrl+Shift+L', run: () => ed?.getAction('editor.action.selectHighlights')?.run() },
    'sel.nextOcc': { label: 'Selection: Add Next Occurrence', key: 'Ctrl+D', run: () => ed?.getAction('editor.action.addSelectionToNextFindMatch')?.run() },
    'view.palette': { label: 'View: Command Palette…', key: 'Ctrl+Shift+P', run: () => palette('>') },
    'view.quickOpen': { label: 'Go to File…', key: 'Ctrl+P', run: () => palette('') },
    'view.explorer': { label: 'View: Show Explorer', key: 'Ctrl+Shift+E', run: () => toggleSidebar(true, 'explorer') },
    'view.search': { label: 'View: Show Search', run: () => toggleSidebar(true, 'search') },
    'view.scm': { label: 'View: Show Source Control', key: 'Ctrl+Shift+G', run: () => toggleSidebar(true, 'scm') },
    'view.run': { label: 'View: Show Run and Preview', run: () => toggleSidebar(true, 'run') },
    'view.sessions': { label: 'View: Show Agent Sessions', run: () => toggleSidebar(true, 'agent') },
    'view.sidebar': { label: 'View: Toggle Sidebar', key: 'Ctrl+B', run: () => toggleSidebar() },
    'agent.toggle': { label: 'View: Toggle Agent Panel', key: 'Ctrl+Shift+A', run: () => showAgent() },
    'agent.new': { label: 'Agent: New Session', run: () => { showAgent(true); Agent.newSession(); } },
    'agent.split': { label: 'Agent: Split Session Pane', run: () => { showAgent(true); Agent.split(); } },
    'agent.askSel': { label: 'Agent: Ask About Selection', run: () => askAgentSelection() },
    'agent.credits': { label: 'Agent: Buy Credits…', run: () => Credits.open() },
    'agent.usage': { label: 'Agent: Show Usage', run: () => Usage.open() },
    'view.graph': { label: 'View: Open Code Graph', run: () => Graph.open() },
    'view.extensions': { label: 'View: Show Extensions', key: 'Ctrl+Shift+X', run: () => toggleSidebar(true, 'extensions') },
    'panel.toggle': { label: 'View: Toggle Panel', key: 'Ctrl+J', run: () => togglePanel() },
    'panel.max': { label: 'View: Maximize Panel', run: () => $('#panel').classList.toggle('max') },
    'panel.problems': { label: 'View: Show Problems', run: () => showPanel('problems', true) },
    'panel.console': { label: 'View: Show Console', run: () => showPanel('console') },
    'terminal.new': { label: 'Terminal: Show Terminal', key: 'Ctrl+`', run: () => showPanel('terminal', true) },
    'terminal.clear': { label: 'Terminal: Clear', run: () => { const t = $('.panel-tabs [data-ptab].active')?.dataset.ptab; if (t === 'console') { $('#consoleOut').textContent = ''; consoleLines = []; } else Terminal.clear(); } },
    'view.minimap': { label: 'View: Toggle Minimap', run: () => Settings.set('editor.minimap.enabled', !G('editor.minimap.enabled')) },
    'view.wrap': { label: 'View: Toggle Word Wrap', key: 'Alt+Z', run: () => Settings.set('editor.wordWrap', G('editor.wordWrap') === 'off' ? 'on' : 'off') },
    'view.zoomIn': { label: 'View: Zoom In (Editor Font)', key: 'Ctrl+=', run: () => Settings.set('editor.fontSize', Math.min(100, opt.fontSize + 1)) },
    'view.zoomOut': { label: 'View: Zoom Out (Editor Font)', key: 'Ctrl+-', run: () => Settings.set('editor.fontSize', Math.max(6, opt.fontSize - 1)) },
    'view.zoomReset': { label: 'View: Reset Zoom (Editor Font)', key: 'Ctrl+0', run: () => Settings.reset('editor.fontSize') },
    'view.uiScaleUp': { label: 'View: Increase UI Scale', run: () => Settings.set('window.uiScale', Math.min(200, Math.round(uiZ * 100) + 10)) },
    'view.uiScaleDown': { label: 'View: Decrease UI Scale', run: () => Settings.set('window.uiScale', Math.max(50, Math.round(uiZ * 100) - 10)) },
    'view.uiScaleReset': { label: 'View: Reset UI Scale', run: () => Settings.reset('window.uiScale') },
    'view.keys': { label: 'View: Toggle Extra Keys Row', run: () => { Settings.set('barn.extraKeys', !opt.keys); toast('Extra keys ' + (opt.keys ? 'on' : 'off')); } },
    'view.theme': { label: 'Preferences: Toggle Light/Dark Theme', run: () => Settings.set('workbench.colorTheme', theme().css === 'light' || theme().css === 'hcl' ? 'Barn Dark' : 'Barn Light') },
    'view.colorTheme': { label: 'Preferences: Color Theme', key: 'Ctrl+K Ctrl+T', run: () => themePicker() },
    'view.sideBarLocation': { label: 'View: Toggle Primary Side Bar Position', run: () => Settings.set('workbench.sideBar.location', G('workbench.sideBar.location') === 'left' ? 'right' : 'left') },
    'view.statusBar': { label: 'View: Toggle Status Bar Visibility', run: () => Settings.set('workbench.statusBar.visible', !G('workbench.statusBar.visible')) },
    'view.activityBar': { label: 'View: Toggle Activity Bar Visibility', run: () => Settings.set('workbench.activityBar.location', G('workbench.activityBar.location') === 'hidden' ? 'default' : 'hidden') },
    'view.breadcrumbs': { label: 'View: Toggle Breadcrumbs', run: () => Settings.set('breadcrumbs.enabled', !G('breadcrumbs.enabled')) },
    'view.whitespace': { label: 'View: Toggle Render Whitespace', run: () => Settings.set('editor.renderWhitespace', G('editor.renderWhitespace') === 'all' ? 'none' : 'all') },
    'view.stickyScroll': { label: 'View: Toggle Sticky Scroll', run: () => Settings.set('editor.stickyScroll.enabled', !G('editor.stickyScroll.enabled')) },
    'view.fullscreen': { label: 'View: Toggle Full Screen', key: 'F11', run: () => { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => {}); } },
    'go.line': { label: 'Go to Line…', key: 'Ctrl+G', run: () => palette(':') },
    'go.symbol': { label: 'Go to Symbol in Editor…', key: 'Ctrl+Shift+O', run: () => palette('@') },
    'go.def': { label: 'Go to Definition', key: 'F12', run: () => ed?.getAction('editor.action.revealDefinition')?.run() },
    'go.next': { label: 'View: Next Editor', key: 'Ctrl+Tab', run: () => { const i = tabs.findIndex(t => t.id === activeTab); tabs.length && activate(tabs[(i + 1) % tabs.length].id); } },
    'go.prev': { label: 'View: Previous Editor', key: 'Ctrl+Shift+Tab', run: () => { const i = tabs.findIndex(t => t.id === activeTab); tabs.length && activate(tabs[(i - 1 + tabs.length) % tabs.length].id); } },
    'preview.open': { label: 'Run: Open Live Preview', key: 'F5', run: () => previewOpen() ? reloadPreview() : openPreview() },
    'preview.reload': { label: 'Run: Reload Preview', run: reloadPreview },
    'preview.popout': { label: 'Run: Open Preview in New Window', run: popoutPreview },
    'preview.close': { label: 'Run: Close Preview', run: closePreview },
    'preview.back': { label: 'Run: Preview Back', hidden: true, run: () => { try { $('#pvFrame').contentWindow.history.back(); } catch {} } },
    'run.file': { label: 'Run: Run Active File', run: () => { const p = activePath(); if (/\.html?$/i.test(p)) openPreview(p); else if (/\.m?js$/i.test(p)) runJs(p); else toast('Open an .html or .js file to run', 'err'); } },
    'run.selection': { label: 'Run: Run Selected Text', run: () => { const s = selectionText(); s ? runJs('', s) : toast('Select some JavaScript first', 'err'); } },
    'run.task': { label: 'Terminal: Run Task…', run: () => menu($('#cmdCenter'), [
      { label: 'Live preview', run: () => openPreview() }, { label: 'Commit & Push', run: () => gitCommit() }, { label: 'Pull', run: gitPull },
      { label: 'git status', run: () => { showPanel('terminal'); Terminal.exec('git status'); } }, { label: 'Export project ZIP', run: exportZip }]) },
    'git.clone': { label: 'Git: Clone…', run: () => cloneDialog() },
    'git.import': { label: 'File: Import GitHub Repository…', run: () => cloneDialog() },
    'git.link': { label: 'Git: Link Project to GitHub Repository…', run: linkRepo },
    'git.commit': { label: 'Git: Commit & Push', run: () => gitCommit() },
    'git.pull': { label: 'Git: Pull', run: gitPull },
    'git.log': { label: 'Git: Show History', run: gitLog },
    'git.refresh': { label: 'Git: Refresh', run: () => { renderScm(); renderTree(); } },
    'git.branch': { label: 'Git: Switch Branch…', run: switchBranch },
    'search.clear': { label: 'Search: Clear Results', run: () => { $('#searchQ').value = ''; runSearch(); } },
    'editor.language': { label: 'Change Language Mode', run: () => { if (!mon || !ed.getModel()) return; menu($('#sbLang'), mon.languages.getLanguages().filter(l => l.aliases).sort((a, b) => a.aliases[0].localeCompare(b.aliases[0])).map(l => ({ label: l.aliases[0], check: ed.getModel().getLanguageId() === l.id, run: () => { mon.editor.setModelLanguage(ed.getModel(), l.id); $('#sbLang').textContent = l.aliases[0]; } }))); } },
    'editor.indent': { label: 'Change Indentation', run: () => menu($('#sbIndent'), [2, 4, 8].map(n => ({ label: n + ' spaces', check: ed?.getModel()?.getOptions().tabSize === n, run: () => { ed?.getModel()?.updateOptions({ tabSize: n, insertSpaces: true }); $('#sbIndent').textContent = 'Spaces: ' + n; } }))) },
    'settings': { label: 'Preferences: Open Settings (UI)', key: 'Ctrl+,', run: () => openSettings() },
    'settings.json': { label: 'Preferences: Open User Settings (JSON)', run: () => openSettingsJson() },
    'settings.modified': { label: 'Preferences: Show Modified Settings', run: () => openSettings('@modified') },
    'settings.accounts': { label: 'Preferences: Accounts (GitHub & Anthropic keys)', run: () => openSettings('@id:github anthropic') },
    'help.welcome': { label: 'Help: Welcome', run: () => showWelcome() },
    'help.keys': { label: 'Help: Keyboard Shortcuts', run: () => dialog({ title: 'Keyboard shortcuts', wide: true, html: `<div class="tree" style="max-height:calc(60vh / var(--z, 1))">${Object.values(CMDS).filter(c => c.key).map(c => `<div class="row" style="padding:0 8px"><span class="nm">${esc(c.label)}</span><kbd>${esc(c.key)}</kbd></div>`).join('')}</div>` }) },
    'help.install': { label: 'Help: Install Barn IDE as an App', run: installApp },
    'help.update': { label: 'Help: Check for Updates…', run: () => Updater.pending ? Updater.show() : Updater.check(true) },
    'help.about': { label: 'Help: About', run: async () => { await Updater.info(); dialog({ title: 'Barn IDE', html: `<p>An open source code editor for Android tablets and the web.</p><p>Version ${esc(Updater.versionText())} · files are kept on this device.</p><p><a class="linkbtn" style="display:inline" data-cmd="help.update">Check for updates</a></p><p class="muted" style="font-size:12px">Editor engine: Monaco Editor (MIT License). Icons: Codicons (CC BY 4.0). ZIP: JSZip (MIT).</p>` }); } }
  };
  function cmd(id, ...a) {
    const c = CMDS[id];
    if (!c) return console.warn('Unknown command', id);
    try { const r = c.run(...a); r?.catch?.(e => toast(e.message, 'err')); } catch (e) { toast(e.message, 'err'); }
  }

  const MENUS = {
    File: ['file.newFile', 'file.newFolder', 'project.new', '-', 'project.menu', 'project.importFolder', 'file.import', 'project.importZip', 'git.import', '-', 'file.save', 'file.saveAll', ['file.autoSave', () => opt.autoSave], '-', 'file.download', 'project.export', '-', 'file.revert', 'file.close', 'file.closeAll', '-', 'settings', 'settings.json', 'view.colorTheme'],
    Edit: ['edit.undo', 'edit.redo', '-', 'edit.cut', 'edit.copy', 'edit.paste', '-', 'edit.find', 'edit.replace', '-', 'edit.findInFiles', '-', 'edit.comment', 'edit.format'],
    Selection: ['sel.all', 'sel.expand', 'sel.shrink', '-', 'sel.copyUp', 'sel.copyDown', 'sel.moveUp', 'sel.moveDown', '-', 'sel.cursorAbove', 'sel.cursorBelow', 'sel.nextOcc', 'sel.allOcc'],
    View: ['view.palette', 'view.quickOpen', 'settings', 'view.colorTheme', '-', 'view.explorer', 'view.search', 'view.scm', 'view.run', 'view.sessions', 'view.extensions', '-', 'view.sidebar', 'agent.toggle', 'panel.toggle', 'panel.problems', 'panel.console', '-', ['view.minimap', () => G('editor.minimap.enabled')], ['view.wrap', () => G('editor.wordWrap') !== 'off'], ['view.keys', () => opt.keys], ['view.statusBar', () => G('workbench.statusBar.visible')], ['view.breadcrumbs', () => G('breadcrumbs.enabled')], ['view.stickyScroll', () => G('editor.stickyScroll.enabled')], 'view.sideBarLocation', 'view.theme', 'view.graph', '-', 'view.zoomIn', 'view.zoomOut', 'view.uiScaleUp', 'view.uiScaleDown', 'view.uiScaleReset', 'view.fullscreen'],
    Go: ['view.quickOpen', 'go.line', 'go.symbol', 'go.def', '-', 'go.next', 'go.prev'],
    Run: ['preview.open', 'preview.reload', 'preview.popout', '-', 'run.file', 'run.selection'],
    Terminal: ['terminal.new', 'terminal.clear', '-', 'run.task', 'git.commit', 'git.pull'],
    Agent: ['agent.toggle', 'agent.new', 'agent.split', 'agent.askSel', 'view.sessions', '-', 'agent.usage', 'agent.credits'],
    Help: ['help.welcome', 'help.keys', '-', 'help.update', 'help.install', 'help.about']
  };
  const menuItems = name => MENUS[name].map(x => {
    if (x === '-') return '-';
    const [id, chk] = Array.isArray(x) ? x : [x];
    const c = CMDS[id];
    return { label: c.label.replace(/^[A-Za-z]+: /, ''), key: c.key, check: chk ? chk() : false, run: () => cmd(id) };
  });
  function buildMenubar() {
    const bar = $('#menubar');
    bar.innerHTML = Object.keys(MENUS).map(n => `<button data-menu="${n}">${n}</button>`).join('');
    const open = b => { const m = menu(b, menuItems(b.dataset.menu)); b.classList.add('open'); m.dataset.for = b.dataset.menu; };
    bar.addEventListener('click', e => { const b = e.target.closest('[data-menu]'); if (b) { const was = b.classList.contains('open'); closeOverlay(); if (!was) open(b); } });
    bar.addEventListener('pointerover', e => { const b = e.target.closest('[data-menu]'); if (b && $('.menu') && $('#menubar>button.open') && !b.classList.contains('open')) { closeOverlay(); open(b); } });
    $('#btnMenuMore').addEventListener('click', e => menu(e.currentTarget, Object.keys(MENUS).map(n => ({ label: n + '  ›', run: () => setTimeout(() => menu($('#btnMenuMore'), menuItems(n)), 0) }))));
  }

  function askAgentSelection() {
    const s = selectionText(), p = activePath();
    showAgent(true);
    const ta = $('#agentArea .apane:last-child textarea');
    if (ta) { ta.value = (p ? `In ${p}` : '') + (s ? `, about this code:\n${s.slice(0, 3000)}\n\n` : ': '); ta.focus(); }
  }

  /* ================= keyboard ================= */
  let chordK = false, chordT;
  function themePicker() {
    const before = G('workbench.colorTheme');
    menu($('#cmdCenter'), Object.keys(THEMES).map(n => ({ label: n, check: n === before, run: () => Settings.set('workbench.colorTheme', n) })));
  }
  function keys(e) {
    const c = e.ctrlKey || e.metaKey, sh = e.shiftKey, k = e.key.toLowerCase();
    let id = null;
    if (c && sh && k === 'p') id = 'view.palette';
    else if (e.key === 'F1') id = 'view.palette';
    else if (c && !sh && k === 'p') id = 'view.quickOpen';
    else if (c && !sh && k === 's') id = 'file.save';
    else if (c && !sh && k === 'n') id = 'file.newFile';
    else if (c && !sh && k === 'w') id = 'file.close';
    else if (c && !sh && k === 'b') id = 'view.sidebar';
    else if (c && !sh && k === 'j') id = 'panel.toggle';
    else if (c && e.key === '`') id = 'terminal.new';
    else if (c && sh && k === 'e') id = 'view.explorer';
    else if (c && sh && k === 'f') id = 'edit.findInFiles';
    else if (c && sh && k === 'g') id = 'view.scm';
    else if (c && sh && k === 'x') id = 'view.extensions';
    else if (c && sh && k === 'a') id = 'agent.toggle';
    else if (c && sh && k === 'o') id = 'go.symbol';
    else if (c && e.key === ',') id = 'settings';
    else if (c && e.key === 'Tab') id = sh ? 'go.prev' : 'go.next';
    else if (e.key === 'F5') id = 'preview.open';
    else if (c && !sh && k === 'g' && !ed?.hasTextFocus()) id = 'go.line';
    else if (c && (e.key === '=' || e.key === '+')) id = 'view.zoomIn';
    else if (c && e.key === '-') id = 'view.zoomOut';
    else if (c && e.key === '0') id = 'view.zoomReset';
    else if (chordK && c && k === 't') id = 'view.colorTheme';
    else if (chordK && k === 's') id = 'file.saveAll';
    if (c && k === 'k' && !sh && !ed?.hasTextFocus()) { chordK = true; clearTimeout(chordT); chordT = setTimeout(() => chordK = false, 1500); e.preventDefault(); e.stopPropagation(); return; }
    if (id) chordK = false;
    else if (e.altKey && k === 'z') id = 'view.wrap';
    else if (e.key === 'Escape' && !$('#overlay').hidden) { closeOverlay(); e.preventDefault(); return; }
    if (id) { e.preventDefault(); e.stopPropagation(); cmd(id); }
  }

  /* ================= wiring ================= */
  function bind() {
    addEventListener('keydown', keys, true);
    $('#overlay').addEventListener('click', closeOverlay);
    document.addEventListener('click', e => {
      const c = e.target.closest('[data-cmd]');
      if (c && !c.disabled) { e.preventDefault(); cmd(c.dataset.cmd); return; }
      const op = e.target.closest('[data-open-project]');
      if (op) return openProject(op.dataset.openProject);
      const dl = e.target.closest('[data-dl]');
      if (dl) return downloadFile(dl.dataset.dl);
      const o = e.target.closest('[data-open]');
      if (o && !e.target.closest('#agentArea')) return openFile(o.dataset.open, +o.dataset.line || 0, +o.dataset.col || 1, +o.dataset.len || 0);
      const pv = e.target.closest('[data-pv]');
      if (pv) return openPreview(pv.dataset.pv);
      const rj = e.target.closest('[data-runjs]');
      if (rj) return runJs(rj.dataset.runjs);
      const ol = e.target.closest('#outlineList [data-line]');
      if (ol) return openFile(activePath(), +ol.dataset.line);
    });
    $('#activitybar').addEventListener('click', e => {
      const b = e.target.closest('[data-view]');
      if (b) {
        const v = b.dataset.view;
        const sb = $('#sidebar');
        if (!sb.classList.contains('closed') && b.classList.contains('active')) toggleSidebar(false);
        else { toggleSidebar(true); showView(v); }
      }
      const gear = e.target.closest('[data-action=settings]');
      if (gear) menu(gear, [{ label: 'Command Palette…', key: 'Ctrl+Shift+P', run: () => cmd('view.palette') }, '-',
        { label: 'Settings', key: 'Ctrl+,', run: () => openSettings() }, { label: 'Open settings.json', run: openSettingsJson },
        { label: 'Keyboard Shortcuts', run: () => cmd('help.keys') }, '-', { label: 'Color Theme…', key: 'Ctrl+K Ctrl+T', run: themePicker },
        { label: 'Accounts…', run: () => cmd('settings.accounts') }, '-',
        Updater.pending ? { label: 'Update Available — Install…', run: () => Updater.show() } : { label: 'Check for Updates…', run: () => Updater.check(true) }], (() => { const r = gear.getBoundingClientRect(); return { x: r.right + 4, y: r.top }; })());
    });
    $('#tabs').addEventListener('click', e => {
      const x = e.target.closest('[data-x]');
      if (x) { e.stopPropagation(); return closeTab(x.dataset.x); }
      const t = e.target.closest('.tab');
      if (t) activate(t.dataset.id);
    });
    $('#tabs').addEventListener('auxclick', e => { const t = e.target.closest('.tab'); if (t && e.button === 1) closeTab(t.dataset.id); });
    $('#tabs').addEventListener('contextmenu', e => {
      const t = e.target.closest('.tab'); if (!t) return; e.preventDefault();
      const tab = tabs.find(x => x.id === t.dataset.id);
      menu(null, [{ label: 'Close', run: () => closeTab(tab.id) }, { label: 'Close Others', run: () => { tabs = [tab]; activate(tab.id); } }, { label: 'Close All', run: () => cmd('file.closeAll') }, '-',
        { label: 'Copy Path', run: () => copyText(tab.path) }, /\.html?$/i.test(tab.path) && { label: 'Open in Preview', run: () => openPreview(tab.path) }, { label: 'Reveal in Explorer', run: () => { selPath = tab.path; let d = dirName(tab.path); while (d) { expanded.add(d); d = dirName(d); } toggleSidebar(true, 'explorer'); renderTree(); } }].filter(Boolean), { x: e.clientX, y: e.clientY });
    });
    $('#cmdCenter').addEventListener('click', () => palette(''));
    $('#btnToggleSide').addEventListener('click', () => toggleSidebar());
    $('#btnToggleAgent').addEventListener('click', () => showAgent());
    $('#btnTogglePanel').addEventListener('click', () => togglePanel());
    $('#btnAccount').addEventListener('click', () => openSettings());
    $('#btnInstall').addEventListener('click', installApp);
    $$('.panel-tabs [data-ptab]').forEach(b => b.addEventListener('click', () => { if (b.dataset.ptab === 'console') b.textContent = 'Console'; showPanel(b.dataset.ptab); }));
    ['#searchQ', '#searchInc'].forEach(s => $(s).addEventListener('input', runSearch));
    ['#searchCase', '#searchWord', '#searchRe'].forEach(s => $(s).addEventListener('click', e => { e.currentTarget.classList.toggle('on'); runSearch(); }));
    $('#searchReplaceAll').addEventListener('click', replaceAll);
    $('#outline').addEventListener('toggle', outline);
    $('#pvPath').addEventListener('keydown', e => { if (e.key === 'Enter') { const p = e.target.value.trim().replace(/^\//, ''); if (F.has(p) || isDir(p)) { previewPath = F.has(p) ? p : p + '/index.html'; reloadPreview(); } else toast('Not found: ' + p, 'err'); } });
    $('#pvDevice').addEventListener('change', e => { const w = e.target.value; $('#pvFrame').style.width = w ? w + 'px' : '100%'; $('#pvFrame').style.flex = 'none'; });
    $('#consoleIn').addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !e.target.value.trim()) return;
      const code = e.target.value; e.target.value = '';
      printConsole('info', ['› ' + code]);
      const w = $('#pvFrame').contentWindow;
      if (previewOpen() && w) w.postMessage({ barnEval: code }, '*'); else runJs('', 'console.log(eval(' + JSON.stringify(code) + '))');
    });
    addEventListener('message', e => { if (e.data && e.data.barnConsole) printConsole(e.data.level, e.data.args || []); });
    addEventListener('resize', () => { if (innerWidth <= 900) { /* drawers start closed on phones */ } });
    addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; $('#btnInstall').hidden = false; });
    addEventListener('appinstalled', () => { $('#btnInstall').hidden = true; toast('Barn IDE installed', 'ok'); });
    matchMedia('(pointer: coarse)').addEventListener?.('change', () => applySettings());
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => applySettings());
    const windowChange = () => { const m = G('files.autoSave'); if (m === 'onWindowChange' || m === 'onFocusChange') saveUnsaved(); writeDrafts(); };
    addEventListener('blur', windowChange);
    document.addEventListener('visibilitychange', () => document.hidden && windowChange());
    addEventListener('pagehide', writeDrafts);
    Settings.on(ids => applySettings(ids));
    bindTree(); bindScm(); bindResizers(); buildMenubar(); buildKeys();
  }
  async function installApp() {
    if (ANDROID) return toast('You\'re already using the Barn IDE app', 'ok');
    if (deferredInstall) { deferredInstall.prompt(); const r = await deferredInstall.userChoice; if (r.outcome === 'accepted') $('#btnInstall').hidden = true; deferredInstall = null; }
    else dialog({ title: 'Install Barn IDE', html: `<p>In Chrome on your tablet, open the <b>⋮</b> menu and choose <b>Add to Home screen</b> or <b>Install app</b>. Barn IDE then opens full screen like a regular app.</p><p class="muted">Installing needs the app to be opened from a website (https), such as your GitHub Pages site.</p>` });
  }

  /* ================= Android app bridge ================= */
  /* The APK provides window.BarnAndroid: saveFile, pickFolder. Java calls the hooks below. */
  let folderBuf = null, folderPd = null;
  function androidImportFolder() {
    folderBuf = []; folderPd = progressDialog('Importing folder');
    folderPd.set(0, 1, 'Choose a folder…');
    BarnAndroid.pickFolder();
  }
  window.__barnFolderFile = (path, b64, n, total) => {
    if (!folderBuf) return;
    folderPd?.set(n, total, path);
    const bytes = b64ToBytes(b64);
    if (!BINARY_EXT.has(extOf(path))) {
      try { const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); if (!text.includes('\u0000')) { folderBuf.push({ path, text, binary: false, size: bytes.length }); return; } } catch {}
    }
    folderBuf.push({ path, binary: true, b64, size: bytes.length });
  };
  window.__barnFolderDone = async (name, err) => {
    const recs = folderBuf; folderBuf = null; folderPd?.close(); folderPd = null;
    if (err) return toast(err, 'err', 6000);
    if (!recs || !recs.length) return toast('No files imported');
    const p = await createProject(name || 'Imported', recs);
    openProject(p.id);
    toast(`Imported ${recs.length} files`, 'ok');
  };
  window.__barnSaved = (name, ok) => toast(ok ? 'Saved ' + name : 'Could not save ' + name, ok ? 'ok' : 'err');
  /* Android back button: close whatever is on top, return true when handled */
  window.__barnBack = () => {
    if (Splash.open) return false;
    if ($('.xq-dim')) { $('.xq-dim').dispatchEvent(new PointerEvent('pointerdown')); return true; }
    if (!$('#overlay').hidden) { closeOverlay(); return true; }
    if (innerWidth <= 900 && !$('#sidebar').classList.contains('closed')) { toggleSidebar(false); return true; }
    if (innerWidth <= 900 && !$('#agentArea').classList.contains('closed')) { showAgent(false); return true; }
    if (previewOpen()) { closePreview(); return true; }
    if (!$('#panel').classList.contains('closed')) { togglePanel(false); return true; }
    return false;
  };

  /* ================= expose for other modules ================= */
  Object.assign(IDE, {
    files: F, project: null, paths, isDir, listDir, openFile, createFile, setText, mkdir, deletePath, renamePath,
    openPreview, pickHtml, runJs, cloneDialog, exportZip, changes, gitPull, gitLog, gitCommit, activePath, selectionText,
    monaco: () => mon, editor: () => ed, showPanel, fileIcon, addExtTab, titleExtTab, dropTab, saveAll: () => saveAll(), save: p => saveRec(F.get(p), true),
    showView: v => { toggleSidebar(true); showView(v); }, refreshIcons: () => { renderTree(); renderTabs(); },
    fetchFile: async p => { const r = F.get(p); if (r?.stub && P.gh) { const n = { ...(await GH.fetchStub(P.gh, r)), pid: P.id }; F.set(p, n); await Store.put('files', n); } },
    consoleLog: () => consoleLines, menu, dialog, showAgent, openSettings, toast, cmd, langOf, registerTheme, unregisterThemes, applyTheme: () => applySettings(['workbench.colorTheme']),
    getText: p => { const r = F.get(p); return r ? (r.model && !r.model.isDisposed() ? r.model.getValue() : r.text || '') : ''; }
  });

  /* ================= boot ================= */
  async function boot() {
    applySettings();
    bind();
    toggleSidebar(S('sideOpen') ? S('sideOpen') === '1' : innerWidth > 900);
    showView(S('view') || 'explorer');
    if (innerWidth <= 900 || S('agentOpen') === '0') showAgent(false); else showAgent(true);
    togglePanel(S('panelOpen') === '1');
    setAccount();
    Terminal.init();
    status('Loading editor…');
    const [m] = await Promise.all([loadMonaco(), Preview.init()]);
    mon = m;
    status(mon ? '' : 'Basic editor (offline) — reconnect for the full editor');
    initEditor();
    let list = await listProjects();
    if (!list.length) list = [await sampleProject()];
    const last = S('lastProject');
    await openProject(list.find(p => p.id === last)?.id || list[0].id);
    Agent.init();
    Updater.init();
    Usage.init();
    Extensions.init();
  }
  boot().catch(e => { console.error(e); toast('Barn IDE failed to start: ' + e.message, 'err', 10000); });
})();
