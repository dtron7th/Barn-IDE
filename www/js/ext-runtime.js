/* Barn IDE — runs extensions. Each extension's own code runs in a worker inside a sandboxed frame
   (vendor/ext/host.js, built from ext-src/), so it can't touch this page or your saved keys. It talks to
   the editor through the messages handled here. */
const ExtRuntime = (() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const S = k => { try { return localStorage.getItem('barn.' + k); } catch { return null; } };
  const hosts = new Map();       // extension id → running host
  const exts = new Map();        // extension id → installed record (with .manifest)
  const owner = new Map();       // command id → extension id
  const ctxKeys = {};            // when-clause context (setContext)
  let mon = null, ed = null, hostSrc = null, bootDone = false;

  /* ---------- packages on this device ---------- */
  let dbp;
  const db = () => dbp ||= new Promise((res, rej) => { const r = indexedDB.open('barn-extensions', 1); r.onupgradeneeded = () => { r.result.createObjectStore('pkg'); r.result.createObjectStore('state'); }; r.onsuccess = () => res(r.result); r.onerror = () => { dbp = null; rej(r.error); }; });
  const dbDo = async (store, mode, f) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, mode), q = f(t.objectStore(store)); t.oncomplete = () => res(q?.result); t.onerror = t.onabort = () => rej(t.error || new Error('Not enough space on this device')); }); };
  const savePackage = (id, buf) => dbDo('pkg', 'readwrite', s => s.put(buf, id)), getPackage = id => dbDo('pkg', 'readonly', s => s.get(id));
  const dropPackage = async id => { await dbDo('pkg', 'readwrite', s => s.delete(id)); await dbDo('state', 'readwrite', s => s.delete(id)); };

  /* ---------- names: the extension sees the project at /workspace ---------- */
  const W = 'file:///workspace/';
  const uriOf = p => W + p.split('/').map(encodeURIComponent).join('/');
  const uStr = u => typeof u === 'string' ? u : u?.$uri || '';
  const pathOf = u => { u = uStr(u); if (!u.startsWith('file:///workspace')) return null; const p = u.slice(W.length).split(/[?#]/)[0].split('/').map(decodeURIComponent).join('/'); return p.split('/').includes('..') ? null : p; };
  const modelPath = m => m.uri.scheme === 'file' ? decodeURIComponent(m.uri.path.slice(1)) : null;
  const modelUri = m => { if (m._extUri) return m._extUri; const p = modelPath(m); return p && IDE.files.has(p) ? uriOf(p) : null; };
  const virt = new Map(); // uri → model for documents that aren't project files
  const modelFor = u => { u = uStr(u); if (virt.has(u)) return virt.get(u); const p = pathOf(u); return p == null ? null : mon?.editor.getModels().find(m => modelPath(m) === p && m.uri.scheme === 'file') || null; };
  const monUri = u => { const p = pathOf(u); return p == null ? mon.Uri.parse(uStr(u)) : mon.Uri.parse('file:///' + p.split('/').map(encodeURIComponent).join('/')); };

  /* ---------- when clauses ---------- */
  function when(expr, extra = {}) {
    if (!expr) return true;
    const ap = IDE.activePath?.() || '', m = ed?.getModel(), sel = ed?.getSelection();
    const c = { editorLangId: m?.getLanguageId(), resourceLangId: m?.getLanguageId(), resourceExtname: /\.[^./]+$/.exec(extra.path ?? ap)?.[0] || '', resourceFilename: (extra.path ?? ap).split('/').pop(), resourcePath: '/workspace/' + (extra.path ?? ap), resourceScheme: 'file', resource: uriOf(extra.path ?? ap), editorIsOpen: !!m, editorFocus: !!m, editorTextFocus: !!m, textInputFocus: !!m, editorHasSelection: !!(sel && !sel.isEmpty()), editorReadonly: false, isLinux: true, isMac: false, isWindows: false, isWeb: false, isFileSystemResource: true, workspaceFolderCount: 1, workbenchState: 'folder', activeEditor: 'workbench.editors.files.textFileEditor', true: true, false: false, ...ctxKeys, ...extra };
    const get = k => k in c ? c[k] : k.startsWith('config.') ? Settings.get(k.slice(7)) ?? defaults()[k.slice(7)] : undefined;
    const toks = expr.match(/\s*(=~\s*\/(?:\\.|[^/\\])+\/[a-z]*|\|\||&&|==?=?|!==?|>=|<=|>|<|!|\(|\)|'[^']*'|[^\s()!=<>&|']+)/g)?.map(x => x.trim()) || []; let i = 0;
    const val = t => t[0] === "'" ? t.slice(1, -1) : t;
    const atom = () => {
      const t = toks[i++]; if (t === '!') return !atom(); if (t === '(') { const v = or(); i++; return v; } if (t === undefined) return false;
      const n = toks[i];
      if (n && n.startsWith('=~')) { i++; const r = /^=~\s*\/(.*)\/([a-z]*)$/.exec(n); try { return new RegExp(r[1], r[2]).test(String(get(t) ?? '')); } catch { return false; } }
      if (/^(={2,3}|!==?|>=?|<=?)$/.test(n || '')) { i++; const b = val(toks[i++] || ''), a = get(t); if (n[0] === '=') return String(a) === b || (a === undefined && b === 'false'); if (n[0] === '!') return String(a) !== b; return n === '>' ? +a > +b : n === '<' ? +a < +b : n === '>=' ? +a >= +b : +a <= +b; }
      if (n === 'in' || (n === 'not' && toks[i + 1] === 'in')) { const neg = n === 'not'; i += neg ? 2 : 1; const l = get(toks[i++]), v = get(t), h = Array.isArray(l) ? l.includes(v) : !!(l && typeof l === 'object' && v in l); return neg ? !h : h; }
      return !!get(t);
    };
    const and = () => { let v = atom(); while (toks[i] === '&&') { i++; const b = atom(); v = v && b; } return v; };
    const or = () => { let v = and(); while (toks[i] === '||') { i++; const b = and(); v = v || b; } return v; };
    try { return or(); } catch { return false; }
  }

  /* ---------- settings ---------- */
  let defCache = null;
  const props = x => [].concat(x.manifest?.contributes?.configuration || []).flatMap(c => Object.entries(c?.properties || {}));
  function defaults() {
    if (defCache) return defCache; const o = {};
    for (const s of Settings.all) if (s.type !== 'secret' && !s.ext) o[s.id] = Settings.defOf(s);
    for (const x of exts.values()) if (!x.disabled) { Object.assign(o, x.manifest?.contributes?.configurationDefaults || {}); for (const [k, p] of props(x)) o[k] = p.default !== undefined ? p.default : { boolean: false, string: '', number: 0, integer: 0, array: [], object: {} }[[].concat(p.type)[0]] ?? null; }
    return defCache = o;
  }
  const conf = () => ({ user: JSON.parse(Settings.json()), defs: defaults() });
  function addSettings(x) {
    const cat = 'Extensions', list = [];
    for (const [id, p] of props(x)) {
      const t = [].concat(p.type)[0], desc = String(p.markdownDescription || p.description || '').replace(/`#?([^`#]+)#?`/g, '$1').slice(0, 600), b = { id, cat, sub: x.displayName, desc, ext: x.id };
      if (Settings.by[id]) continue;
      if (Array.isArray(p.enum) && p.enum.every(e => typeof e === 'string')) list.push({ ...b, type: 'enum', enum: [...p.enum], enumDesc: p.enumDescriptions, def: p.enum.includes(p.default) ? p.default : p.enum[0] });
      else if (t === 'boolean') list.push({ ...b, type: 'boolean', def: !!p.default }); else if (t === 'number' || t === 'integer') list.push({ ...b, type: 'number', def: p.default ?? 0, min: p.minimum, max: p.maximum });
      else if (t === 'string') list.push({ ...b, type: 'string', def: p.default ?? '' }); else if (t === 'array' && (p.default || []).every(v => typeof v === 'string')) list.push({ ...b, type: 'array', item: 'string', def: p.default || [] });
      /* anything else (objects) can be set in settings.json */
    }
    Settings.addExtension(list);
  }

  /* ---------- hosts ---------- */
  const themeKind = () => ({ light: 1, dark: 2, midnight: 2, hc: 3, hcl: 4 }[document.body.dataset.theme] || 2);
  function docOf(m) { return { uri: modelUri(m), lang: m.getLanguageId(), version: m.getVersionId(), text: m.getValue(), dirty: !!IDE.files.get(modelPath(m) || '')?.unsaved }; }
  const sels = () => (ed.getSelections() || []).map(s => [s.selectionStartLineNumber - 1, s.selectionStartColumn - 1, s.positionLineNumber - 1, s.positionColumn - 1]);
  const vis = () => { const v = ed.getVisibleRanges()[0]; return v ? [v.startLineNumber - 1, v.startColumn - 1, v.endLineNumber - 1, v.endColumn - 1] : [0, 0, 0, 0]; };
  const activeInfo = () => { const m = ed?.getModel(), u = m && modelUri(m); if (!u) return null; const o = m.getOptions(); return { uri: u, sel: sels(), vis: vis(), opt: { tabSize: o.tabSize, insertSpaces: o.insertSpaces } }; };
  const wsFiles = () => { const out = []; let size = 0; for (const [p, r] of IDE.files) { if (r.stub) continue; if (r.binary) { if (r.b64 && r.b64.length < 3e6 && size < 4e7) { out.push([p, b64ToBytes(r.b64)]); size += r.b64.length; } } else { const t = IDE.getText(p); if (size < 4e7) { out.push([p, t]); size += t.length; } } } return out; };

  class Host {
    constructor(x) { this.x = x; this.id = x.id; this.seq = 0; this.wait = new Map(); this.prov = new Map(); this.cmds = new Set(); this.dead = false; this.state = 'starting'; this.un = []; }
    async start() {
      const vsix = await getPackage(this.id); if (!vsix) throw new Error('Its files are missing. Uninstall it and install it again.');
      if (!hostSrc) { const r = await fetch('vendor/ext/host.js').catch(() => null); if (!r || !r.ok) throw new Error('This copy of Barn IDE has no extension host (vendor/ext/host.js).'); hostSrc = await r.text(); }
      const st = await dbDo('state', 'readonly', s => s.get(this.id)) || {}; this.saved = st;
      const f = this.frame = document.createElement('iframe'); f.hidden = true; f.setAttribute('sandbox', 'allow-scripts'); f.title = 'Extension host';
      f.srcdoc = `<script>onmessage=function(e){if(e.source!==parent||!e.data.src)return;var u=URL.createObjectURL(new Blob([e.data.src],{type:'text/javascript'})),w=new Worker(u),p=e.data.port;w.onerror=function(x){p.postMessage({m:'crash',a:[x.message||'The extension host could not start']})};w.postMessage({src:u,port:p},[p])}<\/script>`;
      const loaded = new Promise(r => f.onload = r); document.body.appendChild(f); await loaded; if (this.dead) return;
      const ch = new MessageChannel(); this.port = ch.port1; this.port.onmessage = e => this.recv(e.data);
      f.contentWindow.postMessage({ src: hostSrc, port: ch.port2 }, '*', [ch.port2]);
      let machine = S('machineId'); if (!machine) { machine = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''); try { localStorage.setItem('barn.machineId', machine); } catch {} }
      const p = this.call('start', { id: this.id, pkg: this.x.manifest, vsix, project: { id: IDE.project.id, name: IDE.project.name }, files: wsFiles(), docs: mon ? mon.editor.getModels().filter(modelUri).map(docOf) : [], active: ed && activeInfo(), conf: conf(), theme: { kind: themeKind() }, state: st, machine, others: [...exts.values()].filter(o => o !== this.x && !o.disabled).map(o => ({ id: o.id, pkg: o.manifest || { name: o.name }, langs: (o.manifest?.contributes?.languages || []).map((l, i) => [l.configuration, o.languages?.[i]?.config]).filter(l => l[0] && l[1]) })) });
      await Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('It took too long to start.')), 45000))]);
      this.state = 'running';
    }
    call(m, ...a) { if (this.dead) return Promise.reject(new Error('The extension stopped')); return new Promise((res, rej) => { const id = ++this.seq; this.wait.set(id, { res, rej }); this.port.postMessage({ id, m, a }); }); }
    tell(m, ...a) { if (!this.dead && this.port) this.port.postMessage({ m, a }); }
    async recv(x) {
      if (this.dead) return;
      if (x.r !== undefined) { const w = this.wait.get(x.r); if (w) { this.wait.delete(x.r); x.e ? w.rej(new Error(x.e)) : w.res(x.v); } return; }
      const f = api[x.m]; let v, e; try { if (!f) throw new Error('Unknown request ' + x.m); v = f(this, ...(x.a || [])); if (v?.then) v = await v; } catch (q) { e = q?.message || String(q); }
      if (x.id && !this.dead) this.port.postMessage({ r: x.id, v: e || v === undefined ? null : v, e });
    }
    kill() {
      if (this.dead) return; this.dead = true;
      for (const w of this.wait.values()) w.rej(new Error('The extension stopped')); this.wait.clear();
      this.prov.forEach(p => p.d?.forEach(d => d.dispose())); this.cmds.forEach(c => { if (owner.get(c) === this.id) owner.delete(c); });
      if (mon) for (const m of mon.editor.getModels()) this.diagIds?.forEach(i => mon.editor.setModelMarkers(m, `ext:${this.id}:${i}`, []));
      this.un.forEach(f => { try { f(); } catch {} }); this.frame?.remove(); this.port?.close();
      $$(`[data-exthost="${CSS.escape(this.id)}"]`).forEach(n => n.remove()); decoTypes.forEach((t, k) => { if (t.host === this) dropDeco(k); });
      panels.forEach((p, k) => { if (p.host === this) closePanel(k, true); });
    }
  }
  const runnable = x => x.manifest && !x.native && !x.disabled && !!(x.manifest.main || x.manifest.browser);
  function activate(id) {
    const x = exts.get(id); if (!x || !runnable(x)) return Promise.resolve(null);
    let h = hosts.get(id); if (h) return h.ready;
    h = new Host(x); hosts.set(id, h); x.error = null;
    h.ready = (async () => {
      for (const d of x.manifest.extensionDependencies || []) { const o = [...exts.keys()].find(k => k.toLowerCase() === d.toLowerCase()); if (o && o !== id) await activate(o).catch(() => {}); }
      try { await h.start(); return h; }
      catch (e) { if (h.dead) return null; x.error = e.message; h.kill(); if (hosts.get(id) === h) hosts.delete(id); output(x.displayName, 'Could not start: ' + e.message + '\n'); IDE.toast(`${x.displayName} couldn't start: ${e.message}`, 'err', 8000); changed(); throw e; }
    })(); h.ready.catch(() => {}); return h.ready;
  }
  function stop(id) { const h = hosts.get(id); if (!h) return; hosts.delete(id); h.tell('stop'); h.kill(); }
  const changed = () => Extensions.redraw?.();
  const all = (m, ...a) => hosts.forEach(h => h.tell(m, ...a));

  /* activation events */
  function eventsOf(x) { const c = x.manifest.contributes || {}; return [...(x.manifest.activationEvents || []), ...(c.commands || []).map(k => 'onCommand:' + k.command), ...Object.values(c.views || {}).flat().map(v => 'onView:' + v.id), ...(c.languages || []).map(l => 'onLanguage:' + l.id)]; }
  function trigger(ev) { const ps = []; for (const x of exts.values()) if (runnable(x) && !hosts.has(x.id) && !x.error && eventsOf(x).includes(ev)) ps.push(activate(x.id)); return Promise.allSettled(ps); }
  function startUp(x) {
    if (!runnable(x)) return; const ev = eventsOf(x), langs = new Set((mon?.editor.getModels() || []).filter(modelUri).map(m => m.getLanguageId()));
    const go = ev.some(e => e === '*' || e === 'onStartupFinished' || (e.startsWith('onLanguage:') && langs.has(e.slice(11))) || e === 'onLanguage' || (e.startsWith('workspaceContains:') && hasFile(e.slice(18)))) || !ev.length;
    if (go) activate(x.id).catch(() => {});
  }
  const glob = g => { let r = '', d = 0; for (let i = 0; i < g.length; i++) { const c = g[i]; if (c === '*') { if (g[i + 1] === '*') { if (g[i + 2] === '/') { r += '(?:.*/)?'; i += 2; } else { r += '.*'; i++; } } else r += '[^/]*'; } else if (c === '?') r += '[^/]'; else if (c === '{') { r += '(?:'; d++; } else if (c === '}' && d) { r += ')'; d--; } else if (c === ',' && d) r += '|'; else r += c.replace(/[.+^$()|[\]\\]/g, '\\$&'); } return new RegExp('^' + r + ')'.repeat(d) + '$'); };
  const hasFile = g => { const re = glob(g); for (const p of IDE.files.keys()) if (re.test(p)) return true; return false; };

  /* ---------- output panel ---------- */
  const channels = new Map(); let curOut = '';
  function output(name, text) { const had = channels.has(name); channels.set(name, ((channels.get(name) || '') + text).slice(-200000)); if (!curOut) curOut = name; if (!had) drawOutSel(); if (curOut === name) drawOut(); }
  const drawOutSel = () => { const s = $('#outSel'); if (s) s.innerHTML = [...channels.keys()].map(n => `<option ${n === curOut ? 'selected' : ''}>${esc(n)}</option>`).join(''); };
  let outQ = 0; const drawOut = () => { cancelAnimationFrame(outQ); outQ = requestAnimationFrame(() => { const o = $('#outText'); if (o) { o.textContent = channels.get(curOut) || ''; o.scrollTop = o.scrollHeight; } }); };

  /* ---------- small pieces of UI ---------- */
  const iconHtml = i => !i ? '' : i.$img ? `<img class="xi" alt="" src="${esc(i.$img)}">` : i.$icon ? `<i class="codicon codicon-${esc(i.$icon.replace(/~.*/, '').replace(/[^\w-]/g, ''))}"${i.color ? ` style="color:var(--vscode-${esc(i.color.replace(/\./g, '-').replace(/[^\w-]/g, ''))})"` : ''}></i>` : '';
  const labelHtml = t => esc(t).replace(/\$\(([\w-]+)(~spin)?\)/g, (m, n, s) => `<i class="codicon codicon-${n}${s ? ' codicon-modifier-spin' : ''}"></i>`);
  const color = c => !c ? '' : typeof c === 'string' ? c : c.$color ? `var(--vscode-${c.$color.replace(/\./g, '-').replace(/[^\w-]/g, '')})` : '';
  function message(h, kind, text, items = [], o = {}) {
    if (o.modal) return IDE.dialog({ title: h.x.displayName, text: text + (o.detail ? '\n\n' + o.detail : ''), buttons: [{ label: items.length ? 'Cancel' : 'OK', value: '-1' }, ...items.map((t, i) => ({ label: t, value: String(i), primary: !i }))] }).then(r => r && r.btn !== '-1' ? +r.btn : null);
    return new Promise(res => {
      let box = $('#extMsgs'); if (!box) { box = document.createElement('div'); box.id = 'extMsgs'; document.body.appendChild(box); }
      const d = document.createElement('div'); d.className = 'xmsg ' + kind; d.dataset.exthost = h.id;
      d.innerHTML = `<i class="codicon codicon-${{ info: 'info', warn: 'warning', error: 'error' }[kind]}"></i><div class="xmsg-b"><div class="xmsg-t">${esc(text)}</div><div class="xmsg-f"><span>${esc(h.x.displayName)}</span>${items.map((t, i) => `<button class="btn sm${i ? '' : ' primary'}" data-i="${i}">${esc(t)}</button>`).join('')}</div></div><button class="xmsg-x" title="Close"><i class="codicon codicon-close"></i></button>`;
      const end = v => { d.remove(); res(v); }; d.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) end(+b.dataset.i); else if (e.target.closest('.xmsg-x')) end(null); });
      box.appendChild(d); while (box.children.length > 5) box.firstChild.querySelector('.xmsg-x').click(); if (!items.length) setTimeout(() => d.isConnected && end(null), kind === 'error' ? 12000 : 7000);
    });
  }
  /* pick list / input box, also used by createQuickPick and createInputBox */
  let quickBox = null;
  function openQuick(o) {
    quickBox?.close('hide'); const dim = document.createElement('div'); dim.className = 'xq-dim'; const box = document.createElement('div'); box.className = 'palette xq'; dim.appendChild(box); document.body.appendChild(dim);
    box.innerHTML = `<div class="xq-h"><span class="xq-t"></span><span class="xq-b"></span></div><input spellcheck="false" autocomplete="off" autocapitalize="off"><div class="xq-m"></div><div class="list"></div><div class="btns xq-ok" hidden><button class="btn primary">OK</button></div>`;
    const inp = $('input', box), list = $('.list', box); let st = {}, shown = [], hl = 0; const picked = new Set();
    const q = { set(s) {
      const first = !st.kind; if (first || s.value !== st.value) if (inp.value !== s.value) inp.value = s.value || ''; const newItems = first || JSON.stringify(s.items) !== JSON.stringify(st.items); st = s; st.kind = o.kind; if (newItems) { picked.clear(); (s.items || []).forEach((it, i) => it.picked && picked.add(i)); (s.selectedItems || []).forEach(i => i >= 0 && picked.add(i)); }
      inp.type = s.password ? 'password' : 'text'; inp.placeholder = s.placeholder || ''; inp.disabled = s.enabled === false; $('.xq-t', box).textContent = (s.title || '') + (s.totalSteps ? ` (${s.step}/${s.totalSteps})` : ''); $('.xq-h', box).hidden = !s.title && !s.buttons?.length; $('.xq-b', box).innerHTML = (s.buttons || []).map((b, i) => `<button data-b="${i}" title="${esc(b.tip || '')}">${iconHtml(b.icon)}</button>`).join('');
      const err = s.validationMessage; const m = $('.xq-m', box); m.textContent = err || s.prompt || (s.busy ? 'Loading…' : ''); m.classList.toggle('err', !!err); m.hidden = !m.textContent; $('.xq-ok', box).hidden = !(o.kind === 'input' || s.canSelectMany); draw();
    }, close(why) { if (quickBox !== q) return; quickBox = null; dim.remove(); if (why === 'hide') o.hide?.(); } };
    function draw() {
      if (o.kind !== 'pick') return; const f = inp.value.trim().toLowerCase(); shown = [];
      (st.items || []).forEach((it, i) => { if (it.sep ? !f : !f || it.always || it.label.toLowerCase().includes(f) || (st.matchOnDescription && (it.description || '').toLowerCase().includes(f)) || (st.matchOnDetail && (it.detail || '').toLowerCase().includes(f))) shown.push(i); });
      if (shown.length > 400) shown.length = 400; hl = Math.min(hl, shown.length - 1); while (st.items?.[shown[hl]]?.sep && hl < shown.length - 1) hl++; if (hl < 0) hl = 0;
      list.innerHTML = shown.map((i, k) => { const it = st.items[i]; return it.sep ? `<div class="xq-sep">${esc(it.label)}</div>` : `<div class="it${k === hl ? ' hl' : ''}" data-k="${k}">${st.canSelectMany ? `<input type="checkbox" tabindex="-1" ${picked.has(i) ? 'checked' : ''}>` : ''}${iconHtml(it.icon)}<span class="xq-l"><span>${labelHtml(it.label)}${it.description ? ` <small>${labelHtml(it.description)}</small>` : ''}</span>${it.detail ? `<small class="xq-d">${labelHtml(it.detail)}</small>` : ''}</span>${(it.btns || []).map((b, j) => `<button data-ib="${i},${j}" title="${esc(b.tip || '')}">${iconHtml(b.icon)}</button>`).join('')}</div>`; }).join('') || '<div class="it muted">No matches</div>';
      o.active?.(shown.length && !st.items[shown[hl]]?.sep ? [shown[hl]] : []);
    }
    const accept = () => { if (o.kind === 'input') return o.accept(inp.value); if (st.canSelectMany) return o.accept([...picked]); o.accept(shown[hl] === undefined ? [] : [shown[hl]]); };
    inp.addEventListener('input', () => { st.value = inp.value; hl = 0; draw(); o.value?.(inp.value); });
    box.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); accept(); } else if (e.key === 'Escape') { e.preventDefault(); q.close('hide'); } else if (/^Arrow(Up|Down)$/.test(e.key) && o.kind === 'pick') { e.preventDefault(); const d = e.key === 'ArrowDown' ? 1 : -1; let k = hl + d; while (st.items[shown[k]]?.sep) k += d; if (k >= 0 && k < shown.length) { hl = k; draw(); $('.hl', list)?.scrollIntoView({ block: 'nearest' }); } } e.stopPropagation(); });
    box.addEventListener('click', e => { const b = e.target.closest('[data-b]'), ib = e.target.closest('[data-ib]'), it = e.target.closest('[data-k]'); if (b) return o.btn?.(+b.dataset.b); if (ib) return o.ibtn?.(ib.dataset.ib.split(',').map(Number)); if (it) { hl = +it.dataset.k; const i = shown[hl]; if (st.canSelectMany) { picked.has(i) ? picked.delete(i) : picked.add(i); draw(); } else accept(); } else if (e.target.closest('.xq-ok')) accept(); });
    dim.addEventListener('pointerdown', e => { if (e.target === dim) q.close('hide'); }); quickBox = q; setTimeout(() => inp.focus(), 0); q.input = inp; return q;
  }

  /* ---------- decorations ---------- */
  const decoTypes = new Map(); let sheet = null, cssN = 0; const cssCache = new Map();
  const CSSOK = ['color', 'backgroundColor', 'border', 'borderColor', 'borderRadius', 'borderSpacing', 'borderStyle', 'borderWidth', 'outline', 'outlineColor', 'outlineStyle', 'outlineWidth', 'fontStyle', 'fontWeight', 'textDecoration', 'cursor', 'opacity', 'letterSpacing', 'margin', 'width', 'height'];
  function cssClass(o, pseudo = '') {
    if (!o) return undefined; const key = pseudo + JSON.stringify(o); if (cssCache.has(key)) return cssCache.get(key);
    if (!sheet) { const s = document.createElement('style'); document.head.appendChild(s); sheet = s.sheet; }
    const n = 'xd' + ++cssN; sheet.insertRule(`.${n}${pseudo}{}`, sheet.cssRules.length); const st = sheet.cssRules[sheet.cssRules.length - 1].style; let any = false;
    const set = (k, v) => { if (v == null || v === '') return; v = typeof v === 'object' ? color(v) : String(v); if (/url\(|expression|position\s*:/i.test(v)) return; v = v.split(';')[0]; st.setProperty(k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), v); any = true; };
    for (const k of CSSOK) set(k, o[k]); if (pseudo) { st.setProperty('content', o.contentText ? JSON.stringify(String(o.contentText)).replace(/\\n/g, ' ') : '""'); st.setProperty('white-space', 'pre'); any = true; if (o.contentIconPath?.$img) st.setProperty('content', `url(${JSON.stringify(o.contentIconPath.$img)})`); }
    if (o.gutterIconPath?.$img && pseudo === '') { st.setProperty('background', `url(${JSON.stringify(o.gutterIconPath.$img)}) center/${/^[\w%. ]+$/.test(o.gutterIconSize || '') ? o.gutterIconSize : 'contain'} no-repeat`); any = true; }
    const c = any ? n : undefined; cssCache.set(key, c); return c;
  }
  const decoOpts = o => { if (!o) return {}; const { before, after, gutterIconPath, gutterIconSize, ...txt } = o; return { inlineClassName: o.isWholeLine ? undefined : cssClass(txt), className: o.isWholeLine ? cssClass(txt) : undefined, isWholeLine: !!o.isWholeLine, beforeContentClassName: before && (before.contentText || before.contentIconPath || before.width) ? cssClass(before, '::before') : undefined, afterContentClassName: after && (after.contentText || after.contentIconPath || after.width) ? cssClass(after, '::after') : undefined, glyphMarginClassName: gutterIconPath ? cssClass({ gutterIconPath, gutterIconSize }) : undefined, overviewRuler: o.overviewRulerColor ? { color: typeof o.overviewRulerColor === 'string' ? o.overviewRulerColor : { id: o.overviewRulerColor.$color }, position: o.overviewRulerLane || 2 } : undefined, stickiness: o.rangeBehavior ?? 1 }; };
  function dropDeco(k) { const t = decoTypes.get(k); if (!t) return; t.ids.forEach((ids, m) => { if (!m.isDisposed()) m.deltaDecorations(ids, []); }); decoTypes.delete(k); }

  /* ---------- pages made by extensions (webviews) ---------- */
  const panels = new Map(); const wvs = new Map(); // host id + number → frame
  const wkey = (h, n) => h.id + '#' + n;
  function themeCss() {
    const src = $$('style.monaco-colors').map(s => s.textContent).join('\n'), v = {}; for (const m of src.matchAll(/(--vscode-[\w-]+):\s*([^;}]+)/g)) v[m[1]] = m[2];
    const cs = getComputedStyle(document.body), g = k => cs.getPropertyValue(k).trim(); const set = (k, x) => { v['--vscode-' + k] = x; };
    for (const [k, x] of Object.entries({ 'editor-background': '--bg2', 'editor-foreground': '--ink', foreground: '--ink', 'sideBar-background': '--bg', 'sideBar-foreground': '--ink', 'panel-background': '--bg', 'panel-border': '--line', 'button-background': '--accent', 'button-hoverBackground': '--accent2', 'button-secondaryBackground': '--bg4', 'button-secondaryForeground': '--ink', 'input-background': '--bg3', 'input-foreground': '--ink', 'input-border': '--line', 'dropdown-background': '--bg3', 'dropdown-foreground': '--ink', 'dropdown-border': '--line', 'textLink-foreground': '--accent2', 'textLink-activeForeground': '--accent2', descriptionForeground: '--ink2', focusBorder: '--accent', 'badge-background': '--bg4', 'badge-foreground': '--ink', 'list-hoverBackground': '--hover', 'list-activeSelectionBackground': '--sel', 'list-activeSelectionForeground': '--white', 'editorWidget-background': '--bg3', errorForeground: '--red', 'textCodeBlock-background': '--bg4', 'widget-border': '--line' })) set(k, g(x));
    set('button-foreground', '#ffffff'); set('font-family', g('--font')); set('font-size', '13px'); set('font-weight', 'normal'); set('editor-font-family', g('--mono')); set('editor-font-size', Settings.get('editor.fontSize') + 'px');
    return `:root{${Object.entries(v).map(([k, x]) => k + ':' + x.replace(/[<{}]/g, '')).join(';')};color-scheme:${/^(1|4)$/.test(themeKind()) ? 'light' : 'dark'}}body{background:transparent;color:var(--vscode-foreground);font-family:var(--vscode-font-family);font-size:13px;margin:0;padding:0 20px}a{color:var(--vscode-textLink-foreground)}`;
  }
  function setPage(f, html, scripts, state) {
    /* The bridge needs scripts, so pages that ask for none get them removed by a content policy instead */
    const nonce = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16)).join('');
    const boot = `${scripts ? '' : `<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-${nonce}'">`}<style>${themeCss()}</style><script nonce="${nonce}">(function(){var st=${JSON.stringify(state ?? null).replace(/</g, '\\u003c')},got=false;function s(t,v){parent.postMessage({barnWv:t,v:v},'*')}window.acquireVsCodeApi=function(){if(got)throw new Error('An instance of the VS Code API has already been acquired');got=true;return Object.freeze({postMessage:function(m){s('msg',m)},setState:function(x){st=x;s('state',x);return x},getState:function(){return st||undefined}})};addEventListener('message',function(e){if(e.source===parent&&e.data&&e.data.barnHost){e.stopImmediatePropagation();dispatchEvent(new MessageEvent('message',{data:e.data.v,origin:location.origin}))}},true);addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(a&&!/^#/.test(a.getAttribute('href'))){e.preventDefault();s('link',a.href)}});document.addEventListener('DOMContentLoaded',function(){document.body.classList.add('vscode-${/^(1|4)$/.test(themeKind()) ? 'light' : 'dark'}');s('ready')})})()<\/script>`;
    f._ready = false; f.srcdoc = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + boot) : '<!DOCTYPE html><html><head>' + boot + '</head>' + html + '</html>';
  }
  function makeFrame(h, n) { const f = document.createElement('iframe'); f.className = 'xwv'; f.setAttribute('sandbox', 'allow-scripts allow-forms'); f._h = h; f._n = n; f._q = []; wvs.set(wkey(h, n), f); return f; }
  addEventListener('message', e => {
    const d = e.data; if (!d || !d.barnWv) return; for (const f of wvs.values()) if (f.contentWindow === e.source) {
      if (d.barnWv === 'msg') f._h.tell('handle', f._n, 'msg', d.v); else if (d.barnWv === 'state') f._state = d.v; else if (d.barnWv === 'link') f._h && openLink(f._h, String(d.v)); else if (d.barnWv === 'ready') { f._ready = true; f._q.splice(0).forEach(m => f.contentWindow.postMessage({ barnHost: 1, v: m }, '*')); } return;
    }
  });
  const openLink = async (h, u) => { if (u.startsWith('command:')) return false; if (!/^(https?|mailto):/i.test(u)) return false; window.open(u, '_blank', 'noopener'); return true; };
  function closePanel(k, quiet) { const p = panels.get(k); if (!p) return; panels.delete(k); p.frame.remove(); wvs.delete(k); if (!quiet) p.host.tell('handle', p.n, 'closed'); IDE.dropTab('ext:' + k); }

  /* ---------- side bar views ---------- */
  const viewDefs = new Map(); // view id → { x, el, body, type, name }
  function buildViews(x) {
    const c = x.manifest?.contributes || {}, cont = new Map();
    for (const k of c.viewsContainers?.activitybar || []) cont.set(k.id, k); for (const k of c.viewsContainers?.panel || []) cont.set(k.id, k); for (const k of c.viewsContainers?.secondarySidebar || []) cont.set(k.id, k);
    for (const [cid, views] of Object.entries(c.views || {})) {
      let host; const k = cont.get(cid);
      if (k) {
        const id = 'x:' + cid; let sec = $(`#sidebar .view[data-view="${CSS.escape(id)}"]`);
        if (!sec) {
          sec = document.createElement('section'); sec.className = 'view xview'; sec.dataset.view = id; sec.dataset.extview = x.id; sec.hidden = true; sec.innerHTML = `<div class="view-head"><span>${esc(k.title || x.displayName)}</span></div><div class="xview-b"></div>`; $('#sidebar').appendChild(sec);
          const b = document.createElement('button'); b.dataset.view = id; b.dataset.extview = x.id; b.title = k.title || x.displayName; const ic = String(k.icon || '');
          b.innerHTML = /^\$\(/.test(ic) ? labelHtml(ic) : '<i class="codicon codicon-extensions"></i>'; $('#activitybar .grow').before(b);
          if (!/^\$\(/.test(ic) && ic) fileFrom(x.id, ic).then(u => { if (u) { const s = document.createElement('span'); s.className = 'xmask'; s.style.setProperty('-webkit-mask-image', `url(${JSON.stringify(u)})`); s.style.setProperty('mask-image', `url(${JSON.stringify(u)})`); b.replaceChildren(s); } }).catch(() => {});
        } host = $('.xview-b', sec);
      } else host = $('#sidebar .view[data-view="explorer"]');
      for (const v of views) {
        if (viewDefs.has(v.id)) continue; const el = document.createElement('details'); el.className = 'fold xfold'; el.dataset.extview = x.id; el.open = !!k; el.innerHTML = `<summary><span class="xv-n">${esc(v.name || x.displayName)}</span><small class="xv-d"></small><span class="xv-acts"></span></summary><div class="xv-m muted" hidden></div><div class="xv-b tree small"></div>`; host.appendChild(el);
        const def = { x, id: v.id, el, body: $('.xv-b', el), type: v.type || 'tree', when: v.when, open: new Set(), kids: new Map(), loaded: false }; viewDefs.set(v.id, def);
        el.addEventListener('toggle', () => showDef(def)); bindTreeEl(def);
        $('.xv-acts', el).addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (!b) return; e.preventDefault(); runCommand(b.dataset.c).catch(err); });
      }
    } refreshViews();
  }
  const err = e => IDE.toast(e.message, 'err', 6000);
  function refreshViews() { for (const d of viewDefs.values()) { d.el.hidden = !when(d.when); const acts = menuFor('view/title', { view: d.id }).filter(m => /^navigation/.test(m.group)); $('.xv-acts', d.el).innerHTML = acts.slice(0, 5).map(m => `<button data-c="${esc(m.command)}" title="${esc(m.label)}">${m.icon ? labelHtml(m.icon) : '<i class="codicon codicon-play"></i>'}</button>`).join(''); } }
  async function showDef(d) {
    const shown = d.el.open && !d.el.hidden && !d.el.closest('.view').hidden && !$('#sidebar').classList.contains('closed'); if (!shown) return;
    if (!d.loaded && !d.busy) { d.busy = true; if (!d.body.innerHTML) d.body.innerHTML = '<p class="ext-empty"><i class="codicon codicon-loading codicon-modifier-spin"></i> Loading…</p>'; await trigger('onView:' + d.id); const h = await activate(d.x.id).catch(() => null); d.busy = false; if (!h) { d.body.innerHTML = `<p class="ext-empty">${esc(d.x.error || 'This view isn\'t available.')}</p>`; return; } if (d.type === 'webview' || d.wv) { if (!d.wv) return; d.loaded = true; await h.call('view', d.id).catch(e => { d.body.innerHTML = `<p class="ext-empty err">${esc(e.message)}</p>`; }); } else if (d.tree) loadTree(d); else welcome(d); }
  }
  function welcome(d) { const w = (d.x.manifest.contributes?.viewsWelcome || []).filter(v => v.view === d.id && when(v.when)); d.body.innerHTML = w.map(v => `<div class="xwel">${String(v.contents).split('\n').map(l => { const m = /^\s*\[([^\]]+)\]\(command:([^)?]+)[^)]*\)\s*$/.exec(l); return m ? `<button class="btn primary block" data-wc="${esc(m[2])}">${labelHtml(m[1])}</button>` : l.trim() ? `<p>${esc(l).replace(/\[([^\]]+)\]\((https:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')}</p>` : ''; }).join('')}</div>`).join('') || '<p class="ext-empty">Nothing to show here.</p>'; }
  async function loadTree(d) { const h = hosts.get(d.x.id); if (!h) return; d.loaded = true; const my = d.gen = (d.gen || 0) + 1; d.kids.clear(); const open = d.open; d.open = new Set(); const get = async (p, key) => { const l = await h.call('tree', d.id, p); d.kids.set(p, l); for (const i of l) { i.key = key + '/' + i.label; if (i.state === 2 && !d.seen?.has(i.key) || open.has(i.key)) { d.open.add(i.key); await get(i.h, i.key); } } }; try { await get(null, ''); } catch (e) { d.body.innerHTML = `<p class="ext-empty err">${esc(e.message)}</p>`; return; } if (my === d.gen) drawTree(d); }
  function drawTree(d) {
    const rows = [], walk = (p, dep) => { for (const i of d.kids.get(p) || []) { const op = d.open.has(i.key), acts = menuFor('view/item/context', { view: d.id, viewItem: i.ctx }).filter(m => /^inline/.test(m.group)); rows.push(`<div class="row" data-h="${i.h}" title="${esc(i.tip || i.label)}" style="padding-left:${8 + dep * 14}px"><span class="tw">${i.state ? `<i class="codicon codicon-chevron-${op ? 'down' : 'right'}"></i>` : ''}</span>${i.icon ? `<span class="ficon">${iconHtml(i.icon)}</span>` : i.file ? IDE.fileIcon(i.file) : ''}<span class="nm">${esc(i.label)} <small class="muted">${esc(i.desc || '')}</small></span>${acts.map(m => `<button data-c="${esc(m.command)}" title="${esc(m.label)}">${m.icon ? labelHtml(m.icon) : '<i class="codicon codicon-play"></i>'}</button>`).join('')}</div>`); if (op) walk(i.h, dep + 1); } };
    walk(null, 0); if (rows.length) d.body.innerHTML = rows.join(''); else welcome(d); const m = $('.xv-m', d.el); m.hidden = !d.message; m.textContent = d.message || '';
  }
  function bindTreeEl(d) {
    const item = e => { const r = e.target.closest('[data-h]'); if (!r) return null; for (const l of d.kids.values()) { const i = l.find(q => q.h === +r.dataset.h); if (i) return i; } };
    d.body.addEventListener('click', async e => {
      const w = e.target.closest('[data-wc]'); if (w) return runCommand(w.dataset.wc).catch(err); const i = item(e); if (!i) return; const h = hosts.get(d.x.id), b = e.target.closest('[data-c]'); if (b) return runCommand(b.dataset.c, { $tree: d.id, h: i.h }).catch(err);
      h?.tell('treeEv', d.id, 'sel', [i.h]); $$('.row.sel', d.body).forEach(r => r.classList.remove('sel')); e.target.closest('.row').classList.add('sel'); (d.seen ||= new Set()).add(i.key);
      if (i.state) { if (d.open.has(i.key)) { d.open.delete(i.key); h?.tell('treeEv', d.id, 'col', i.h); } else { d.open.add(i.key); h?.tell('treeEv', d.id, 'exp', i.h); if (!d.kids.has(i.h)) { const l = await h.call('tree', d.id, i.h).catch(() => []); l.forEach(k => k.key = i.key + '/' + k.label); d.kids.set(i.h, l); } } drawTree(d); }
      if (i.cmd) h?.call('held', i.cmd.n).catch(err);
    });
    d.body.addEventListener('contextmenu', e => { const i = item(e); if (!i) return; e.preventDefault(); const l = menuFor('view/item/context', { view: d.id, viewItem: i.ctx }).filter(m => !/^inline/.test(m.group)); if (l.length) IDE.menu(null, l.map(m => ({ label: m.label, run: () => runCommand(m.command, { $tree: d.id, h: i.h }).catch(err) })), { x: e.clientX, y: e.clientY }); });
  }
  async function fileFrom(id, p) { const buf = await getPackage(id); if (!buf) return null; const z = await JSZip.loadAsync(buf), f = z.file('extension/' + p.replace(/^\.?\//, '')); if (!f) return null; return `data:${mimeOf(p)};base64,${await f.async('base64')}`; }

  /* ---------- commands and menus ---------- */
  const cmdDef = id => { for (const x of exts.values()) if (!x.disabled) { const c = x.manifest?.contributes?.commands?.find(c => c.command === id); if (c) return { ...c, x }; } return null; };
  const title = c => { const t = typeof c.title === 'string' ? c.title : c.title?.value || c.command, g = typeof c.category === 'string' ? c.category : c.category?.value; return g ? `${g}: ${t}` : t; };
  function menuFor(where, extra) { const out = []; for (const x of exts.values()) if (!x.disabled) for (const m of x.manifest?.contributes?.menus?.[where] || []) { if (!m.command || !when(m.when, extra)) continue; const c = cmdDef(m.command); if (!c || !when(c.enablement, extra)) continue; out.push({ command: m.command, label: typeof c.title === 'string' ? c.title : c.title?.value, icon: typeof c.icon === 'string' && /^\$\(/.test(c.icon) ? c.icon : '', group: m.group || '' }); } return out.sort((a, b) => a.group.localeCompare(b.group)); }
  /* VS Code's own commands that extensions call, and what they do here. Anything not listed is refused. */
  const trig = a => () => ed?.trigger('extension', a, null), act = a => () => ed?.getAction(a)?.run();
  const BUILTIN = {
    setContext: (k, v) => { ctxKeys[k] = v; clearTimeout(BUILTIN.t); BUILTIN.t = setTimeout(refreshViews, 100); }, 'vscode.open': u => { const p = pathOf(u); if (p != null) return IDE.openFile(p); return openLink(null, uStr(u)); }, 'vscode.openFolder': () => IDE.cmd('project.menu'), 'vscode.diff': (a, b) => { const p = pathOf(b) ?? pathOf(a); if (p != null) IDE.openFile(p); },
    'workbench.action.files.save': () => IDE.cmd('file.save'), 'workbench.action.files.saveAll': () => IDE.cmd('file.saveAll'), 'workbench.action.files.newUntitledFile': () => IDE.cmd('file.newFile'), 'workbench.action.closeActiveEditor': () => IDE.cmd('file.close'), 'workbench.action.openSettings': q => IDE.openSettings(typeof q === 'string' ? q.replace(/^@ext:\S*\s*/, '') : ''), 'workbench.action.openSettingsJson': () => IDE.cmd('settings.json'), 'workbench.action.showCommands': () => IDE.cmd('view.palette'), 'workbench.action.quickOpen': () => IDE.cmd('view.quickOpen'), 'workbench.action.gotoLine': () => IDE.cmd('go.line'),
    'workbench.action.terminal.focus': () => IDE.cmd('terminal.new'), 'workbench.action.output.toggleOutput': () => IDE.showPanel('output'), 'workbench.action.problems.focus': () => IDE.showPanel('problems'), 'workbench.action.toggleSidebarVisibility': () => IDE.cmd('view.sidebar'), 'workbench.view.explorer': () => IDE.cmd('view.explorer'), 'workbench.view.extensions': () => IDE.cmd('view.extensions'), 'workbench.action.reloadWindow': () => restart(), 'workbench.action.selectTheme': () => IDE.cmd('view.colorTheme'), 'workbench.action.nextEditor': () => IDE.cmd('go.next'), 'workbench.action.previousEditor': () => IDE.cmd('go.prev'), 'revealInExplorer': () => IDE.cmd('view.explorer'), 'revealFileInOS': () => IDE.cmd('view.explorer'),
    'editor.action.formatDocument': act('editor.action.formatDocument'), 'editor.action.triggerSuggest': trig('editor.action.triggerSuggest'), 'editor.action.triggerParameterHints': trig('editor.action.triggerParameterHints'), 'editor.action.rename': act('editor.action.rename'), 'editor.action.commentLine': act('editor.action.commentLine'), 'editor.action.selectAll': trig('editor.action.selectAll'), 'editor.action.clipboardCopyAction': act('editor.action.clipboardCopyAction'), 'editor.action.clipboardCutAction': act('editor.action.clipboardCutAction'), 'editor.action.clipboardPasteAction': act('editor.action.clipboardPasteAction'), 'editor.action.insertLineAfter': act('editor.action.insertLineAfter'), 'editor.action.showHover': act('editor.action.showHover'), 'editor.action.goToDeclaration': act('editor.action.revealDefinition'), 'editor.action.revealDefinition': act('editor.action.revealDefinition'), 'editor.action.referenceSearch.trigger': act('editor.action.referenceSearch.trigger'), 'editor.action.quickFix': act('editor.action.quickFix'), 'editor.action.marker.next': act('editor.action.marker.next'), 'editor.action.insertSnippet': a => ed?.getContribution('snippetController2')?.insert(a?.snippet || ''),
    'editor.fold': act('editor.fold'), 'editor.unfold': act('editor.unfold'), 'editor.foldAll': act('editor.foldAll'), 'editor.unfoldAll': act('editor.unfoldAll'), undo: trig('undo'), redo: trig('redo'), tab: trig('tab'), outdent: trig('outdent'), deleteLeft: trig('deleteLeft'), deleteRight: trig('deleteRight'), type: a => ed?.trigger('extension', 'type', { text: String(a?.text ?? '') }), 'default:type': a => ed?.trigger('extension', 'default:type', { text: String(a?.text ?? '') }), cancelSelection: trig('cancelSelection'), cursorMove: a => { const m = { left: 'cursorLeft', right: 'cursorRight', up: 'cursorUp', down: 'cursorDown', wrappedLineStart: 'cursorHome', wrappedLineEnd: 'cursorEnd' }[a?.to]; if (m) for (let i = 0; i < Math.min(1000, a.value || 1); i++) ed?.trigger('extension', m + (a.select ? 'Select' : ''), null); },
    revealLine: a => ed?.revealLine((a?.lineNumber || 0) + 1), 'simpleBrowser.show': u => openLink(null, uStr(u)), 'markdown.showPreview': () => {}, 'livePreview.start.preview.atFile': u => IDE.openPreview(pathOf(u) || undefined)
  };
  for (const k of ['cursorLeft', 'cursorRight', 'cursorUp', 'cursorDown', 'cursorHome', 'cursorEnd', 'cursorWordLeft', 'cursorWordRight', 'cursorTop', 'cursorBottom', 'scrollLineUp', 'scrollLineDown', 'cursorLeftSelect', 'cursorRightSelect', 'cursorUpSelect', 'cursorDownSelect', 'cursorHomeSelect', 'cursorEndSelect', 'cursorUndo', 'expandLineSelection', 'deleteWordLeft', 'deleteWordRight', 'lineBreakInsert']) BUILTIN[k] = trig(k);
  async function runCommand(id, ...a) {
    const n = natives.get(id); if (n) return n(...a);
    let own = owner.get(id); if (!own) { const c = cmdDef(id); if (c) { if (c.x.error) c.x.error = null; const h = await activate(c.x.id); own = owner.get(id) || (h && c.x.id); } else { await trigger('onCommand:' + id); own = owner.get(id); } }
    if (own) { const h = await activate(own); if (!h) throw new Error('This extension isn\'t running'); return h.call('cmd', id, a); }
    if (Object.hasOwn(BUILTIN, id) && id !== 't') return BUILTIN[id](...a);
    if (viewDefs.has(id.replace(/\.focus$/, ''))) return revealView(id.replace(/\.focus$/, '')); if (/^workbench\.view\.extension\./.test(id)) return IDE.showView('x:' + id.slice(25));
    throw new Error(`command '${id}' not found`);
  }
  function revealView(id) { const d = viewDefs.get(id); if (!d) return; IDE.showView(d.el.closest('.view').dataset.view); d.el.open = true; showDef(d); }
  /* key bindings: "ctrl+k ctrl+x" */
  let chord = null, chordT;
  function onKey(e) {
    if (/^(Control|Shift|Alt|Meta)$/.test(e.key) || quickBox) return; const inEd = ed?.hasTextFocus(); if (!inEd && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
    let k = e.key.toLowerCase(); if (/^Key[A-Z]$/.test(e.code)) k = e.code[3].toLowerCase(); else if (/^Digit\d$/.test(e.code)) k = e.code[5]; k = { arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right', ' ': 'space' }[k] || k;
    const mods = [(e.ctrlKey || e.metaKey) && 'ctrl', e.shiftKey && 'shift', e.altKey && 'alt'].filter(Boolean); if (!mods.length && k.length === 1) { chord = null; return; }
    const s = [...mods, k].join('+'), full = chord ? chord + ' ' + s : s; let hit = null, pre = false;
    for (const x of exts.values()) if (!x.disabled) for (const b of [].concat(x.manifest?.contributes?.keybindings || [])) { const key = (b.linux || b.key || '').toLowerCase().split(' ').map(p => { const q = p.split('+'), kk = q.pop() || '+'; return [...['ctrl', 'shift', 'alt'].filter(m => q.includes(m) || (m === 'ctrl' && (q.includes('cmd') || q.includes('meta')))), { escape: 'escape' }[kk] || kk].join('+'); }).join(' '); if (key === full && when(b.when, { editorTextFocus: !!inEd, editorFocus: !!inEd, textInputFocus: !!inEd })) hit = b; else if (key.startsWith(full + ' ')) pre = true; }
    clearTimeout(chordT); if (hit) { chord = null; e.preventDefault(); e.stopPropagation(); runCommand(hit.command, ...(hit.args !== undefined ? [hit.args] : [])).catch(err); } else if (pre && !(s === 'ctrl+k' && !chord && !inEd)) { chord = full; chordT = setTimeout(() => chord = null, 1500); if (s !== 'ctrl+k') { e.preventDefault(); e.stopPropagation(); } } else chord = null;
  }

  /* ---------- preview extensions: they need a web server, so they drive Barn IDE's own (live-server.js), or Live Preview ---------- */
  const natives = new Map(), NATIVE = /^(ritwickdey\.liveserver|ritwickdey\.vscode-live-server-plus-plus|ms-vscode\.live-server|yandeu\.five-server|glenn2223\.live-server|negokaz\.live-server-preview)$/i;
  const isNative = id => NATIVE.test(id);
  const goLive = p => LiveServer.enabled() ? LiveServer.start(p) : IDE.openPreview(p);
  const goOff = () => { if (LiveServer.port) LiveServer.stop(); IDE.cmd('preview.close'); };
  function addNative(x) {
    for (const c of x.manifest.contributes?.commands || []) { const off = /offline|stop|close|\bend\b|quit/i.test(c.command), on = !off && /live|open|start|preview|server/i.test(c.command) && !/setting|workspace|log|debug|deny|share/i.test(c.command); if (off) natives.set(c.command, goOff); else if (on) natives.set(c.command, u => goLive(pathOf(u) || undefined)); else natives.set(c.command, () => IDE.toast('Barn IDE\'s Live Preview doesn\'t need this command')); }
    const b = document.createElement('button'); b.dataset.extview = x.id; b.innerHTML = '<i class="codicon codicon-broadcast"></i> <span>Go Live</span>';
    const live = () => LiveServer.port || (!LiveServer.enabled() && !$('#previewPane').hidden);
    b.addEventListener('click', () => { if (live()) goOff(); else goLive(); });
    const sync = () => { $('span', b).textContent = LiveServer.port ? 'Stop Live :' + LiveServer.port : live() ? 'Stop Live' : 'Go Live'; b.title = `${x.displayName}: ${live() ? 'stop' : LiveServer.enabled() ? 'open this page in Chrome' : 'open this page in Live Preview'}`; };
    const mo = new MutationObserver(sync); mo.observe($('#previewPane'), { attributes: true, attributeFilter: ['hidden'] }); sync(); x._un = [() => mo.disconnect(), LiveServer.onChange(sync)]; $('#sbPos').before(b);
  }

  /* ---------- what a running extension can ask for ---------- */
  const fileArg = u => { const p = pathOf(u); if (p == null || !p) throw new Error('Extensions can only use files in the open project'); return p; };
  const toMon = e => ({ range: e.range, text: e.text, forceMoveMarkers: true });
  const conv = l => ({ uri: monUri(l.uri), range: l.sel || l.range, targetSelectionRange: l.sel });
  function reg(h, n, kind, sel, meta) {
    const L = mon.languages, s = sel.map(x => { const o = {}; if (x.language) o.language = x.language; if (x.scheme && x.scheme !== 'file') o.scheme = x.scheme; if (x.pattern) o.pattern = x.pattern.replace(/^\/workspace\//, '**/'); return o; }).filter((x, i) => !(sel[i].scheme && !['file', '*'].includes(sel[i].scheme) && !virt.size && sel[i].scheme !== 'untitled')); if (!s.length) return;
    const em = new mon.Emitter(); const ask = (k, m, a = {}) => { const u = modelUri(m); return u ? h.call('prov', n, k, u, a).catch(e => { if (!h.dead) output(h.x.displayName, `[${k}] ${e.message}\n`); return null; }) : null; };
    const at = p => [p.lineNumber - 1, p.column - 1], rg = r => [r.startLineNumber - 1, r.startColumn - 1, r.endLineNumber - 1, r.endColumn - 1]; const cmd = c => c && c.n ? { id: 'barn.ext.held', title: c.title, tooltip: c.tooltip, arguments: [{ ext: h.id, n: c.n }] } : undefined; const locP = k => ({ [`provide${k}`]: async (m, p, c) => (await ask({ Definition: 'definition', TypeDefinition: 'typeDefinition', Implementation: 'implementation', Declaration: 'declaration', References: 'references' }[k], m, { pos: at(p), decl: c?.includeDeclaration }) || []).map(conv) });
    const ci = (i, dr) => ({ ...i, command: cmd(i.cmd), range: i.range || dr });
    const make = {
      completion: () => L.registerCompletionItemProvider(s, { triggerCharacters: meta.triggers, async provideCompletionItems(m, p, c) { const w = m.getWordUntilPosition(p), dr = { insert: { startLineNumber: p.lineNumber, endLineNumber: p.lineNumber, startColumn: w.startColumn, endColumn: p.column }, replace: { startLineNumber: p.lineNumber, endLineNumber: p.lineNumber, startColumn: w.startColumn, endColumn: m.getWordAtPosition(p)?.endColumn || p.column } }; const r = await ask('completion', m, { pos: at(p), kind: c.triggerKind, ch: c.triggerCharacter }); return r && { incomplete: r.incomplete, suggestions: r.items.map(i => ci(i, dr)) }; }, resolveCompletionItem: meta.resolve ? async i => { const r = await h.call('resolve', i.n, 'completion').catch(() => null); return r ? { ...i, detail: r.detail ?? i.detail, documentation: r.documentation ?? i.documentation, additionalTextEdits: r.additionalTextEdits ?? i.additionalTextEdits, command: cmd(r.cmd) || i.command } : i; } : undefined }),
      inline: () => L.registerInlineCompletionsProvider(s, { provideInlineCompletions: async (m, p, c) => ({ items: await ask('inline', m, { pos: at(p), kind: c.triggerKind }) || [] }), freeInlineCompletions() {} }), hover: () => L.registerHoverProvider(s, { provideHover: (m, p) => ask('hover', m, { pos: at(p) }) }),
      definition: () => L.registerDefinitionProvider(s, locP('Definition')), typeDefinition: () => L.registerTypeDefinitionProvider(s, locP('TypeDefinition')), implementation: () => L.registerImplementationProvider(s, locP('Implementation')), declaration: () => L.registerDeclarationProvider(s, locP('Declaration')), references: () => L.registerReferenceProvider(s, locP('References')),
      highlight: () => L.registerDocumentHighlightProvider(s, { provideDocumentHighlights: async (m, p) => await ask('highlight', m, { pos: at(p) }) || [] }), symbols: () => L.registerDocumentSymbolProvider(s, { displayName: h.x.displayName, provideDocumentSymbols: async m => await ask('symbols', m) || [] }),
      format: () => L.registerDocumentFormattingEditProvider(s, { displayName: h.x.displayName, provideDocumentFormattingEdits: async (m, opt) => await ask('format', m, { opt: { tabSize: opt.tabSize, insertSpaces: opt.insertSpaces } }) || [] }), formatRange: () => L.registerDocumentRangeFormattingEditProvider(s, { displayName: h.x.displayName, provideDocumentRangeFormattingEdits: async (m, r, opt) => await ask('formatRange', m, { range: rg(r), opt: { tabSize: opt.tabSize, insertSpaces: opt.insertSpaces } }) || [] }), formatType: () => L.registerOnTypeFormattingEditProvider(s, { autoFormatTriggerCharacters: meta.triggers || ['\n'], provideOnTypeFormattingEdits: async (m, p, ch, opt) => await ask('formatType', m, { pos: at(p), ch, opt: { tabSize: opt.tabSize, insertSpaces: opt.insertSpaces } }) || [] }),
      codeAction: () => L.registerCodeActionProvider(s, { provideCodeActions: async (m, r, c) => ({ actions: (await ask('codeAction', m, { range: rg(r), only: c.only, trigger: c.trigger, diags: c.markers.map(k => ({ message: k.message, line: k.startLineNumber - 1, range: rg(k), severity: { 8: 0, 4: 1, 2: 2, 1: 3 }[k.severity], source: k.source, code: k.code })) }) || []).map(a => ({ title: a.title, kind: a.kind, isPreferred: a.preferred, disabled: a.disabled, diagnostics: c.markers, command: { id: 'barn.ext.action', title: a.title, arguments: [{ ext: h.id, n: a.n }] } })), dispose() {} }) }, { providedCodeActionKinds: meta.kinds }),
      codeLens: () => L.registerCodeLensProvider(s, { onDidChange: em.event, provideCodeLenses: async m => ({ lenses: (await ask('codeLens', m) || []).map(l => ({ range: l.range, command: cmd(l.cmd), n: l.n })), dispose() {} }), resolveCodeLens: async (m, l) => l.command ? l : { ...l, command: cmd(await h.call('resolve', l.n, 'lens').catch(() => null)) } }),
      links: () => L.registerLinkProvider(s, { provideLinks: async m => ({ links: (await ask('links', m) || []).filter(l => l.url).map(l => ({ range: l.range, url: monUri(l.url), tooltip: l.tooltip })) }) }), color: () => L.registerColorProvider(s, { provideDocumentColors: async m => await ask('color', m) || [], provideColorPresentations: async (m, i) => await ask('colorPres', m, { c: i.color, range: rg(i.range) }) || [] }), folding: () => L.registerFoldingRangeProvider(s, { provideFoldingRanges: async m => (await ask('folding', m) || []).map(f => ({ ...f, kind: f.kind ? new L.FoldingRangeKind(f.kind) : undefined })) }),
      signature: () => L.registerSignatureHelpProvider(s, { signatureHelpTriggerCharacters: meta.triggers || [], signatureHelpRetriggerCharacters: meta.re || [], provideSignatureHelp: async (m, p, t, c) => { const v = await ask('signature', m, { pos: at(p), kind: c.triggerKind, ch: c.triggerCharacter, re: c.isRetrigger }); return v && { value: v, dispose() {} }; } }), rename: () => L.registerRenameProvider(s, { provideRenameEdits: async (m, p, name) => { await h.call('prov', n, 'rename', modelUri(m), { pos: at(p), name }); return { edits: [] }; }, resolveRenameLocation: meta.prep ? async (m, p) => await ask('renamePrep', m, { pos: at(p) }) || { range: { startLineNumber: p.lineNumber, startColumn: p.column, endLineNumber: p.lineNumber, endColumn: p.column }, text: '', rejectReason: 'You cannot rename this element.' } : undefined }),
      inlay: () => L.registerInlayHintsProvider(s, { onDidChangeInlayHints: em.event, provideInlayHints: async (m, r) => ({ hints: await ask('inlay', m, { range: rg(r) }) || [], dispose() {} }) }), linked: () => L.registerLinkedEditingRangeProvider(s, { provideLinkedEditingRanges: (m, p) => ask('linked', m, { pos: at(p) }) }), selection: () => L.registerSelectionRangeProvider(s, { provideSelectionRanges: async (m, ps) => await ask('selection', m, { all: ps.map(at) }) || [] }), tokens: () => L.registerDocumentSemanticTokensProvider(s, { getLegend: () => meta.legend, provideDocumentSemanticTokens: m => ask('tokens', m), releaseDocumentSemanticTokens() {} })
    }[kind]; if (make) h.prov.set(n, { d: [make(), em], em });
  }
  async function applyEdits(ops) {
    const groups = new Map(); for (const o of ops) { if (o.t === 'edit') { const k = uStr(o.uri); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o.e); } else { await flush(); const p = fileArg(o.uri); if (o.t === 'create') { if (!IDE.files.has(p)) IDE.createFile(p, o.o.text || '', { open: false }); else if (o.o.overwrite) IDE.setText(p, o.o.text || ''); } else if (o.t === 'delete') await IDE.deletePath(p, true); else if (o.t === 'rename') await IDE.renamePath(p, fileArg(o.to)); } }
    async function flush() { for (const [u, es] of groups) { const m = modelFor(u); if (m) { m.pushStackElement(); m.pushEditOperations(ed?.getModel() === m ? ed.getSelections() : [], es.map(toMon), () => null); m.pushStackElement(); } else { const p = fileArg(u); if (!IDE.files.has(p)) throw new Error('File not found: ' + p); const t = mon.editor.createModel(IDE.getText(p), 'plaintext'); t.pushEditOperations([], es.map(toMon), () => null); const s = t.getValue(); t.dispose(); IDE.setText(p, s); } } groups.clear(); }
    await flush(); return true;
  }
  const progs = new Map(); const sbMsgs = new Map(); const drawSb = () => { const v = [...sbMsgs.values(), ...[...progs.values()].filter(p => p.where === 10).map(p => p.title + (p.message ? ' ' + p.message : ''))].at(-1) || ''; const e = $('#sbExt'); if (e) e.innerHTML = labelHtml(v); };
  const api = {
    crash(h, m) { if (h.state === 'starting') { h.wait.forEach(w => w.rej(new Error(m))); h.wait.clear(); } output(h.x.displayName, m + '\n'); }, log(h, l, t) { output(h.x.displayName, (l === 'log' || l === 'info' ? '' : `[${l}] `) + t + '\n'); }, sync() {},
    'cmd.reg'(h, id) { owner.set(id, h.id); h.cmds.add(id); }, 'cmd.unreg'(h, id) { if (owner.get(id) === h.id) owner.delete(id); h.cmds.delete(id); }, 'cmd.exec': (h, id, a) => runCommand(id, ...a), 'cmd.list': () => [...owner.keys(), ...Object.keys(BUILTIN)],
    'prov.reg': reg, 'prov.unreg'(h, n) { h.prov.get(n)?.d.forEach(d => d.dispose()); h.prov.delete(n); }, 'prov.changed'(h, n) { h.prov.get(n)?.em.fire(); },
    diag(h, c, u, l) { (h.diagIds ||= new Set()).add(c); (h.diags ||= new Map()).set(c + '|' + uStr(u), { c, u: uStr(u), l }); const m = modelFor(u); if (m) mon.editor.setModelMarkers(m, `ext:${h.id}:${c}`, l); },
    'ed.edit'(h, u, es) { const m = modelFor(u); if (!m) return false; const on = ed.getModel() === m; if (on) { ed.pushUndoStop(); ed.executeEdits('extension', es.map(toMon)); ed.pushUndoStop(); } else m.pushEditOperations([], es.map(toMon), () => null); return true; },
    'ed.snippet'(h, u, s, at) { if (ed.getModel() !== modelFor(u)) return false; if (at) ed.setSelections(at.map(r => new mon.Selection(r.startLineNumber, r.startColumn, r.endLineNumber, r.endColumn))); ed.focus(); ed.getContribution('snippetController2').insert(s); return true; },
    'ed.select'(h, u, l) { if (ed.getModel() === modelFor(u) && l.length) ed.setSelections(l.map(s => new mon.Selection(s[0] + 1, s[1] + 1, s[2] + 1, s[3] + 1))); }, 'ed.options'(h, u, o) { const v = {}; if (typeof o.tabSize === 'number') v.tabSize = o.tabSize; if (typeof o.insertSpaces === 'boolean') v.insertSpaces = o.insertSpaces; modelFor(u)?.updateOptions(v); }, 'ed.reveal'(h, u, r, k) { if (ed.getModel() === modelFor(u)) [() => ed.revealRange(r), () => ed.revealRangeInCenter(r), () => ed.revealRangeInCenterIfOutsideViewport(r), () => ed.revealRangeAtTop(r)][k || 0]?.(); },
    async 'ed.show'(h, u, v, sel) { if (v) { const k = uStr(u); let m = virt.get(k); if (!m) { m = mon.editor.createModel(v.text, v.lang); m._extUri = k; virt.set(k, m); hook(m); } else if (m.getValue() !== v.text) m.setValue(v.text); IDE.addExtTab('virt:' + k, { title: decodeURIComponent(k.split('/').pop().replace(/^untitled:/, '')), icon: 'file', model: m, close: () => { virt.delete(k); all('docClose', k); m.dispose(); } }); } else { const p = fileArg(u); if (IDE.activePath() !== p) await IDE.openFile(p); } if (sel) { ed.setSelection(sel); ed.revealRangeInCenterIfOutsideViewport(sel); } sendActive(true); }, 'virt.text'(h, u, t) { virt.get(uStr(u))?.setValue(t); },
    'deco.type'(h, k, o) { decoTypes.set(k, { host: h, o, ids: new Map() }); }, 'deco.drop'(h, k) { dropDeco(k); }, 'deco.set'(h, u, k, rs) { const t = decoTypes.get(k), m = modelFor(u); if (!t || !m) return; const base = t.base ||= decoOpts(t.o); t.ids.set(m, m.deltaDecorations(t.ids.get(m) || [], rs.slice(0, 5000).map(r => { const o = r.o ? { ...base, ...Object.fromEntries(Object.entries(decoOpts({ ...t.o, ...r.o, before: { ...t.o.before, ...r.o.before }, after: { ...t.o.after, ...r.o.after } })).filter(([, v]) => v !== undefined)) } : base; return { range: r.r, options: { description: 'extension', ...o, hoverMessage: r.hover || undefined } }; }))); },
    async 'edit.apply'(h, ops) { return applyEdits(ops); }, async 'doc.save'(h, u) { const p = fileArg(u); if (IDE.files.has(p)) await IDE.save(p); return true; }, async 'doc.saveAll'() { await IDE.saveAll(); return true; }, async 'file.fetch'(h, u) { const p = pathOf(u); const r = p && IDE.files.get(p); if (!r) return null; if (r.stub) { await IDE.fetchFile(p); } const q = IDE.files.get(p); return q.binary ? b64ToBytes(q.b64 || '') : IDE.getText(p); },
    async 'file.write'(h, p, d) { p = p.slice(11); quiet = h; try { if (typeof d === 'string') { if (IDE.files.has(p)) IDE.setText(p, d); else IDE.createFile(p, d, { open: false }); } else { if (IDE.files.has(p)) await IDE.deletePath(p, true); IDE.createFile(p, '', { open: false, binary: true, b64: bytesToB64(d) }); } } finally { quiet = null; } }, 'file.mkdir'(h, p) { IDE.mkdir(p.slice(11)); }, async 'file.delete'(h, p) { p = p.slice(11); if (p) await IDE.deletePath(p, true); }, async 'file.rename'(h, a, b) { if (a.startsWith('/workspace/') && b.startsWith('/workspace/')) await IDE.renamePath(a.slice(11), b.slice(11)); },
    'lang.of': (h, u) => IDE.langOf(uStr(u)), 'lang.all': () => mon.languages.getLanguages().map(l => l.id), 'lang.set'(h, u, l) { const m = modelFor(u); if (m) mon.editor.setModelLanguage(m, l); }, 'lang.conf'(h, l, c) { const re = r => r && (r.$re !== undefined ? new RegExp(r.$re, r.f.replace(/[gy]/g, '')) : undefined); try { mon.languages.setLanguageConfiguration(l, { comments: c.comments, brackets: c.brackets, wordPattern: re(c.wordPattern), autoClosingPairs: c.autoClosingPairs, indentationRules: c.indentationRules && { increaseIndentPattern: re(c.indentationRules.increaseIndentPattern), decreaseIndentPattern: re(c.indentationRules.decreaseIndentPattern) }, onEnterRules: c.onEnterRules?.map(r => ({ beforeText: re(r.beforeText), afterText: re(r.afterText), action: r.action })) }); } catch (e) { console.warn(e); } },
    'conf.set'(h, k, v, unset) { const s = Settings.by[k]; if (s?.type === 'secret' || /^(github|anthropic|barnAgent)\./.test(k)) throw new Error('Extensions can\'t change ' + k); if (unset) Settings.unset(k); else if (s) { const r = Settings.set(k, v); if (r.err) throw new Error(r.err); } else Settings.setRaw(k, v); },
    async state(h, k, v) { h.saved[k] = v; await dbDo('state', 'readwrite', s => s.put(h.saved, h.id)); },
    msg: message, 'q.pick': (h, items, o) => new Promise(res => { let q; q = openQuick({ kind: 'pick', accept: v => { if (!v.length && !o.many) return; q.close(); res(v.map(i => items[i].i)); }, hide: () => res(null) }); q.set({ items, value: '', title: o.title, placeholder: o.placeholder, canSelectMany: o.many, matchOnDescription: o.desc, matchOnDetail: o.detail }); }),
    'q.input': (h, n, o) => new Promise(res => { const st = { value: o.value, title: o.title, prompt: o.prompt, placeholder: o.placeholder, password: o.password }; const check = async v => { if (!o.check) return null; const m = await h.call('handle', n, 'check', v).catch(() => null); if (quickBox === q) q.set({ ...st, value: q.input.value, validationMessage: m || undefined }); return m; }; const q = openQuick({ kind: 'input', value: check, accept: async v => { if (await check(v)) return; q.close(); res(v); }, hide: () => res(null) }); q.set(st); setTimeout(() => { if (o.sel) q.input.setSelectionRange(...o.sel); else q.input.select(); }, 5); if (o.value) check(o.value); }),
    'q.set'(h, n, kind, s) { const t = (e, v) => h.tell('handle', n, e, v); if (!quickBox || quickBox.own !== wkey(h, n)) { const q = openQuick({ kind, value: v => t('value', v), accept: v => t('accept', v), hide: () => t('hide'), active: v => { const k = String(v); if (q0.last !== k) { q0.last = k; t('active', v); } }, btn: i => t('btn', i), ibtn: v => t('ibtn', v) }); const q0 = q; q.own = wkey(h, n); } quickBox.set(s); }, 'q.hide'(h, n) { if (quickBox?.own === wkey(h, n)) quickBox.close(); },
    'sb.set'(h, n, s) { const k = wkey(h, n); let b = $(`#statusbar [data-sb="${CSS.escape(k)}"]`); if (!b) { b = document.createElement('button'); b.dataset.sb = k; b.dataset.exthost = h.id; b._p = s.priority || 0; if (s.alignment === 2) $('#sbPos').before(b); else $('#sbExt').before(b); } b.onclick = s.cmd ? () => h.call('held', s.cmd.n).catch(err) : null; b.innerHTML = labelHtml(s.text); b.title = s.tooltip || s.name || h.x.displayName; b.style.color = color(s.color); b.style.background = color(s.backgroundColor); }, 'sb.hide'(h, n) { $(`#statusbar [data-sb="${CSS.escape(wkey(h, n))}"]`)?.remove(); }, 'sb.msg'(h, n, t) { const k = wkey(h, n); if (t) sbMsgs.set(k, t); else sbMsgs.delete(k); drawSb(); },
    prog(h, n, o) { const k = wkey(h, n); if (!o) { progs.get(k)?.el?.remove(); progs.delete(k); return drawSb(); } let p = progs.get(k); if (!p) { p = { ...o, pct: 0 }; progs.set(k, p); h.un.push(() => { p.el?.remove(); progs.delete(k); drawSb(); }); } if (o.message) p.message = o.message; if (o.inc) p.pct += o.inc; if (p.where === 15) { if (!p.el) { let box = $('#extMsgs'); if (!box) { box = document.createElement('div'); box.id = 'extMsgs'; document.body.appendChild(box); } p.el = document.createElement('div'); p.el.className = 'xmsg info'; p.el.innerHTML = `<i class="codicon codicon-loading codicon-modifier-spin"></i><div class="xmsg-b"><div class="xmsg-t"></div><div class="progress"><i></i></div></div>${p.cancel ? '<button class="btn sm">Cancel</button>' : ''}`; $('button', p.el)?.addEventListener('click', () => h.tell('handle', p.h, 'cancel')); box.appendChild(p.el); } $('.xmsg-t', p.el).textContent = [p.title, p.message].filter(Boolean).join(': '); $('.progress', p.el).hidden = !p.pct; $('.progress i', p.el).style.width = Math.min(100, p.pct) + '%'; } drawSb(); },
    out(h, n, t) { output(n, t); }, 'out.clear'(h, n) { channels.set(n, ''); if (curOut === n) drawOut(); }, 'out.show'(h, n) { if (!channels.has(n)) channels.set(n, ''); curOut = n; drawOutSel(); drawOut(); IDE.showPanel('output'); }, term(h, n, t) { Terminal.print(t.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r\n?/g, '\n').replace(/\n$/, '')); }, 'term.show'() { IDE.showPanel('terminal'); }, 'term.run'(h, n, t) { IDE.showPanel('terminal'); Terminal.print(`${h.x.displayName} wanted to run: ${t}\nBarn IDE has no Linux shell, so this was not run.`, 'w'); },
    'clip.read': () => navigator.clipboard.readText(), 'clip.write': (h, t) => navigator.clipboard.writeText(t), open: openLink, 'ext.activate': async (h, id) => { await activate(id); },
    'panel.open'(h, n, t, o) { const k = wkey(h, n), f = makeFrame(h, n); panels.set(k, { host: h, n, frame: f }); $('#extHostArea').appendChild(f); IDE.addExtTab(k, { title: t, icon: 'preview', frame: f, close: () => closePanel(k) }); }, 'panel.title'(h, n, t) { IDE.titleExtTab(wkey(h, n), t); }, 'panel.show'(h, n) { IDE.addExtTab(wkey(h, n)); }, 'panel.close'(h, n) { closePanel(wkey(h, n), true); },
    'wv.html'(h, n, html, o) { const f = wvs.get(wkey(h, n)); if (f) setPage(f, html, o.scripts, f._state); }, 'wv.post'(h, n, m) { const f = wvs.get(wkey(h, n)); if (!f) return; if (f._ready) f.contentWindow.postMessage({ barnHost: 1, v: m }, '*'); else f._q.push(m); },
    'wview.reg'(h, id) { const d = viewDefs.get(id); if (d) { d.wv = true; d.loaded = false; setTimeout(() => showDef(d), 0); } }, 'wview.id'(h, id, n) { const d = viewDefs.get(id); if (!d) return; const f = makeFrame(h, n); f.dataset.exthost = h.id; d.body.replaceChildren(f); d.el.classList.add('wv'); }, 'view.show'(h, id) { revealView(id); },
    'tree.reg'(h, id) { const d = viewDefs.get(id); if (d) { d.tree = true; d.loaded = false; setTimeout(() => showDef(d), 0); } }, 'tree.unreg'() {}, 'tree.refresh'(h, id) { const d = viewDefs.get(id); if (d?.tree && d.loaded) { clearTimeout(d.t); d.t = setTimeout(() => loadTree(d), 60); } }, 'tree.meta'(h, id, m) { const d = viewDefs.get(id); if (!d) return; if ('message' in m) { d.message = m.message; const e = $('.xv-m', d.el); e.hidden = !m.message; e.textContent = m.message || ''; } if ('description' in m) $('.xv-d', d.el).textContent = m.description || ''; if (m.title) $('.xv-n', d.el).textContent = m.title; }
  };

  /* ---------- editor → extensions ---------- */
  let quiet = null; const hooked = new WeakSet();
  function hook(m) {
    if (hooked.has(m)) return; hooked.add(m); const send = () => { const u = modelUri(m); if (!u) return; all('docOpen', docOf(m)); hosts.forEach(h => h.diags?.forEach(d => { if (d.u === u) mon.editor.setModelMarkers(m, `ext:${h.id}:${d.c}`, d.l); })); trigger('onLanguage:' + m.getLanguageId()); }; setTimeout(send, 0); m._u = null;
    m.onDidChangeContent(e => { const u = modelUri(m); if (u) all('docChange', u, m.getVersionId(), e.changes.map(c => ({ range: c.range, rangeOffset: c.rangeOffset, rangeLength: c.rangeLength, text: c.text }))); });
    m.onDidChangeLanguage(() => { const u = modelUri(m); if (u) { all('docLang', u, m.getLanguageId()); trigger('onLanguage:' + m.getLanguageId()); } }); const u0 = () => modelUri(m) || m._last; m._last = modelUri(m); m.onWillDispose(() => { const u = u0(); if (u) all('docClose', u); });
  }
  let lastActive; function sendActive(force) { const a = ed && activeInfo(); const k = a?.uri; if (!force && k === lastActive) return; lastActive = k; if (a) all('docOpen', docOf(ed.getModel())); all('active', a); refreshViews(); }
  /* icon themes */
  let icons = null;
  async function applyIcons() {
    const want = Settings.get('workbench.iconTheme'); if (icons?.id === want || (!icons && !want)) return; icons?.urls.forEach(u => URL.revokeObjectURL(u)); icons = null;
    if (want) for (const x of exts.values()) if (!x.disabled) for (const t of x.manifest?.contributes?.iconThemes || []) if (t.id === want) try {
      const z = await JSZip.loadAsync(await getPackage(x.id)), base = ('extension/' + t.path.replace(/^\.?\//, '')), dir = base.slice(0, base.lastIndexOf('/')), full = p => { const o = []; for (const s of (dir + '/' + p).split('/')) s === '..' ? o.pop() : s && s !== '.' && o.push(s); return o.join('/'); };
      const j = Settings.parseJsonc((await z.file(base).async('string')).replace(/^\uFEFF/, '')), urls = new Map(), light = document.body.classList.contains('light') ? j.light || {} : {};
      const seen = new Map(); await Promise.all(Object.entries(j.iconDefinitions || {}).map(async ([k, d]) => { if (!d.iconPath) return; const p = full(d.iconPath); if (!seen.has(p)) seen.set(p, (async () => { const f = z.file(p); return f ? URL.createObjectURL(new Blob([await f.async('uint8array')], { type: mimeOf(p) })) : null; })()); const u = await seen.get(p); if (u) urls.set(k, u); }));
      const fonts = {}; for (const f of j.fonts || []) try { const s = f.src[0], b = await z.file(full(s.path)).async('arraybuffer'), n = 'xf-' + f.id.replace(/\W/g, ''); const ff = new FontFace(n, b); await ff.load(); document.fonts.add(ff); fonts[f.id] = n; } catch {}
      icons = { id: want, j, light, urls, fonts }; } catch (e) { output(x.displayName, 'Icon theme: ' + e.message + '\n'); }
    IDE.refreshIcons();
  }
  function fileIcon(p) {
    if (!icons) return null; const { j, light } = icons, n = p.split('/').pop().toLowerCase(), g = (k, x) => light[k]?.[x] ?? j[k]?.[x]; let id = g('fileNames', n);
    if (!id) { const s = n.split('.'); for (let i = 1; i < s.length && !id; i++) id = g('fileExtensions', s.slice(i).join('.')); } id ||= g('languageIds', IDE.langOf(p)) || light.file || j.file; return iconTag(id);
  }
  const iconTag = id => { const u = icons.urls.get(id), d = icons.j.iconDefinitions?.[id]; if (u) return `<img class="ficon xic" alt="" src="${u}">`; if (d?.fontCharacter) { const f = icons.fonts[d.fontId] || Object.values(icons.fonts)[0], ch = /^\\([0-9a-f]+)$/i.exec(d.fontCharacter); if (f) return `<span class="ficon" style="font:16px ${f};color:${/^#[0-9a-f]+$/i.test(d.fontColor || '') ? d.fontColor : 'inherit'}">${ch ? `&#x${ch[1]};` : esc(d.fontCharacter)}</span>`; } return null; };
  function folderIcon(name, open) { if (!icons) return ''; const { j, light } = icons, n = name.toLowerCase(), a = open ? 'folderNamesExpanded' : 'folderNames', b = open ? 'folderExpanded' : 'folder'; const id = light[a]?.[n] ?? j[a]?.[n] ?? light[b] ?? j[b]; return (id && iconTag(id)) || ''; }

  /* syntax coloring from TextMate grammars, for languages the editor has no coloring for */
  let gramScript; const gramDone = new Set();
  async function grammars(x) {
    const list = (x.manifest?.contributes?.grammars || []).filter(g => g.language && !gramDone.has(g.language) && !KNOWN.has(g.language)); if (!list.length || !mon) return;
    list.forEach(g => gramDone.add(g.language)); gramScript ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'vendor/ext/grammar.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    try {
      await gramScript; let texts; const load = () => texts ||= (async () => { const z = await JSZip.loadAsync(await getPackage(x.id)); const out = []; for (const g of x.manifest.contributes.grammars) { const f = z.file('extension/' + g.path.replace(/^\.?\//, '')); if (f) out.push({ scopeName: g.scopeName, text: await f.async('string'), json: /json$/i.test(g.path) }); } return out; })();
      for (const g of list) mon.languages.registerTokensProviderFactory(g.language, { create: async () => BarnGrammar.provider(await load(), g.scopeName, new URL('vendor/ext/onig.wasm', location.href).href, s => Extensions.scopeToken(s)) });
    } catch (e) { output(x.displayName, 'Syntax coloring: ' + e.message + '\n'); }
  }
  let KNOWN = new Set();

  /* ---------- install, remove, project changes ---------- */
  function add(rec, now = true) {
    const x = { ...rec }; // run-time state stays out of the saved record
    remove(x.id, false); exts.set(x.id, x); defCache = null; if (x.disabled || !x.manifest) return; x.native = isNative(x.id); x.error = null;
    addSettings(x); all('conf', conf()); if (x.native) addNative(x); else buildViews(x); grammars(x); drawActions();
    const it = Settings.by['workbench.iconTheme']; for (const t of x.manifest.contributes?.iconThemes || []) if (!it.enum.includes(t.id)) { it.enum.push(t.id); (it.enumDesc ||= []).push(t.label || t.id); }
    if (bootDone) { applyIcons(); if (now) startUp(x); }
  }
  function remove(id, gone = true) {
    stop(id); const x = exts.get(id); if (!x) return; exts.delete(id); defCache = null; (x._un || []).forEach(f => f()); x._un = null;
    if (x.manifest) { for (const c of x.manifest.contributes?.commands || []) natives.delete(c.command); if (gone) { const it = Settings.by['workbench.iconTheme'], ids = (x.manifest.contributes?.iconThemes || []).map(t => t.id); if (ids.includes(Settings.get('workbench.iconTheme'))) Settings.reset('workbench.iconTheme'); it.enum = it.enum.filter(e => !ids.includes(e)); } }
    Settings.removeExtension(id); viewDefs.forEach((d, k) => { if (d.x.id === id) viewDefs.delete(k); }); const shown = $(`#sidebar .view.xview[data-extview="${CSS.escape(id)}"]:not([hidden])`); $$(`[data-extview="${CSS.escape(id)}"]`).forEach(n => n.remove()); if (shown && gone) IDE.showView('extensions'); drawActions();
  }
  let acts = [];
  function drawActions() { /* editor right-click menu */
    acts.forEach(a => a.dispose()); acts = []; if (!ed) return; let n = 0; for (const x of exts.values()) if (!x.disabled) for (const m of (x.manifest?.contributes?.menus?.['editor/context'] || []).slice(0, 12)) { const c = m.command && cmdDef(m.command); if (!c) continue; acts.push(ed.addAction({ id: 'barn.ext.' + m.command + '.' + n, label: typeof c.title === 'string' ? c.title : c.title?.value || m.command, contextMenuGroupId: 'z_ext_' + (m.group || '').split('@')[0].slice(0, 12), contextMenuOrder: n++, precondition: langPre(m.when), run: () => { if (!when(m.when)) return IDE.toast('That isn\'t available for this file'); runCommand(m.command, { $uri: uriOf(IDE.activePath()) }).catch(err); } })); }
  }
  const langPre = w => { const m = /^(?:resourceLangId|editorLangId) ==? ?=?\s*'?([\w-]+)'?$/.exec(w || ''); return m ? `editorLangId == ${m[1]}` : /^editorHasSelection$/.test(w || '') ? 'editorHasSelection' : undefined; };
  async function restart() { const run = [...hosts.keys()]; run.forEach(stop); viewDefs.forEach(d => { d.loaded = false; d.tree = d.wv = false; d.body.innerHTML = ''; }); for (const x of exts.values()) { x.error = null; startUp(x); } viewDefs.forEach(showDef); }

  function init(list) {
    LiveServer.init();
    mon = IDE.monaco(); ed = IDE.editor(); if (mon) KNOWN = new Set(mon.languages.getLanguages().map(l => l.id));
    const sel = $('#outSel'); sel?.addEventListener('change', () => { curOut = sel.value; drawOut(); }); addEventListener('keydown', onKey, true);
    if (mon) {
      mon.editor.registerCommand('barn.ext.held', (_, p) => { hosts.get(p.ext)?.call('held', p.n).catch(err); }); mon.editor.registerCommand('barn.ext.action', (_, p) => { hosts.get(p.ext)?.call('resolve', p.n, 'action').catch(err); });
      mon.editor.registerEditorOpener({ openCodeEditor(src, res, at) { const p = decodeURIComponent(res.path.slice(1)); if (res.scheme !== 'file' || !IDE.files.has(p)) return false; const l = at && (at.startLineNumber || at.lineNumber); IDE.openFile(p, l || 0, at?.startColumn || at?.column || 1); return true; } });
      mon.editor.getModels().forEach(hook); mon.editor.onDidCreateModel(m => { if (m.uri.scheme === 'file') setTimeout(() => m.isDisposed() || hook(m), 0); });
      ed.onDidChangeModel(() => setTimeout(() => sendActive(), 0)); ed.onDidChangeCursorSelection(e => { const m = ed.getModel(), u = m && modelUri(m); if (u && hosts.size) all('selection', u, sels(), null, e.source === 'mouse' ? 2 : e.source === 'keyboard' ? 1 : 3); });
      let st; ed.onDidScrollChange(() => { if (!hosts.size) return; clearTimeout(st); st = setTimeout(() => { const m = ed.getModel(), u = m && modelUri(m); if (u) all('selection', u, null, vis()); }, 80); });
    }
    IDE.on('file', (op, p, d) => { hosts.forEach(h => { if (h !== quiet) h.tell('file', op, p, d); }); if (op === 'save') all('docSave', uriOf(p)); }); IDE.on('project', () => { lastActive = undefined; if (bootDone) restart(); }); IDE.on('view', () => viewDefs.forEach(showDef));
    Settings.on(ids => { all('conf', conf()); if (!ids || ids.includes('workbench.iconTheme')) applyIcons(); if (!ids || ids.includes('workbench.colorTheme')) { all('theme', { kind: themeKind() }); } });
    addEventListener('focus', () => all('focus', true)); addEventListener('blur', () => all('focus', false));
    list.forEach(x => { try { add(x, false); } catch (e) { console.warn('extension', x.id, e); } }); bootDone = true; applyIcons(); setTimeout(() => exts.forEach(startUp), 300);
    const v = S('view'); if (v?.startsWith('x:')) IDE.showView($(`#activitybar [data-view="${CSS.escape(v)}"]`) ? v : 'explorer');
  }
  return { init, add, remove, activate, stop, restart, savePackage, getPackage, dropPackage, runCommand, isNative, fileIcon, folderIcon, menuFor, uriOf, status: id => hosts.get(id)?.state || null, errorOf: id => exts.get(id)?.error,
    showOutput(id) { const x = exts.get(id); if (!x) return; if (!channels.has(x.displayName)) channels.set(x.displayName, 'Nothing has been written yet.\n'); curOut = x.displayName; drawOutSel(); drawOut(); IDE.showPanel('output'); },
    commands() { const out = []; for (const x of exts.values()) if (!x.disabled && x.manifest) { const hid = new Map((x.manifest.contributes?.menus?.commandPalette || []).map(m => [m.command, m.when])); for (const c of x.manifest.contributes?.commands || []) if (when(hid.get(c.command)) && when(c.enablement)) out.push({ id: c.command, label: title(c), run: () => runCommand(c.command).catch(err) }); } return out; } };
})();
