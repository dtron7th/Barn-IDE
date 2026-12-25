/* Barn IDE — Extensions view.
   Browses Open VSX (open-vsx.org), the open extension registry that VS Code-compatible editors use.
   (Microsoft's own Marketplace only allows Microsoft's VS Code products to use it.)
   Any extension can be installed. What each part of one does here:
     • its own program code → runs in Barn IDE's extension host (ext-runtime.js + ext-src/)
     • color themes, icon themes, snippets, languages and syntax coloring → loaded straight into the editor
     • programs made for Windows, Mac or Linux → can't run on a tablet; the rest of the extension still does
   Everything is downloaded once and kept on this device. */
const Extensions = (() => {
  const API = 'https://open-vsx.org/api';
  const KEY = 'barn.extensions';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const num = n => n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(n || 0);
  let installed = {}, ready = false, host = null, query = '', results = null, popular = null, busy = new Set(), searchTimer = null, snippetSubs = [], gen = 0;

  /* the list lives in the browser's database; older versions kept it in localStorage, which is too small */
  async function load() {
    const r = await Store.extList(); if (r) return r;
    try { const o = JSON.parse(localStorage.getItem(KEY)); return o && typeof o === 'object' ? o : {}; } catch { return {}; }
  }
  async function save() { try { await Store.extList(installed); localStorage.removeItem(KEY); return true; } catch (e) { console.error(e); IDE.toast('Not enough space on this device to save that extension', 'err'); return false; } }
  const idOf = x => `${x.namespace}.${x.name}`;
  const jsonc = t => Settings.parseJsonc(t.replace(/^\uFEFF/, ''));

  /* ---------- registry ---------- */
  async function getJSON(url) {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`Open VSX answered ${r.status}`);
    return r.json();
  }
  const search = (q, sort) => getJSON(`${API}/-/search?size=40&includeAllVersions=false${q ? '&query=' + encodeURIComponent(q) : ''}${sort ? '&sortBy=' + sort + '&sortOrder=desc' : ''}`);
  const detail = (ns, name) => getJSON(`${API}/${encodeURIComponent(ns)}/${encodeURIComponent(name)}`);

  /* downloads the extension's package. The Android app can ask the system to do it if the page isn't allowed to. */
  async function downloadPackage(info) {
    const d = info.downloads || {}, t = ['web', 'universal', 'linux-arm64', 'linux-x64', 'alpine-arm64', 'alpine-x64'].find(k => d[k]) || Object.keys(d)[0];
    const url = d[t] || info.files.download, other = url !== info.files.download && info.targetPlatform !== t;
    try { const r = await fetch(url); if (!r.ok) throw new Error('Download failed (' + r.status + ')'); return { buf: await r.arrayBuffer(), other }; }
    catch (e) {
      const H = window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.CapacitorHttp; if (!H) throw e;
      const r = await H.get({ url, responseType: 'arraybuffer' }); if (r.status !== 200) throw new Error('Download failed (' + r.status + ')');
      return { buf: b64ToBytes(r.data).buffer, other };
    }
  }
  function zipReader(zip) {
    return async path => { const o = []; for (const s of path.split('/')) s === '..' ? o.pop() : s && s !== '.' && o.push(s); const clean = o.join('/'), f = zip.file('extension/' + clean); if (!f) throw new Error('Missing file in extension: ' + clean); return f.async('string'); };
  }
  /* "%key%" texts come from package.nls.json */
  function translate(v, nls) {
    if (typeof v === 'string') { const m = /^%([^%]+)%$/.exec(v); return m && m[1] in nls ? (typeof nls[m[1]] === 'string' ? nls[m[1]] : nls[m[1]].message) : v; }
    if (Array.isArray(v)) return v.map(x => translate(x, nls));
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, translate(x, nls)])) : v;
  }

  /* ---------- what an extension brings ---------- */
  function support(pkg, info) {
    const c = (pkg && pkg.contributes) || {}, uses = [], n = (a, w) => a?.length && uses.push(`${a.length} ${w}${a.length > 1 ? 's' : ''}`);
    n(c.themes, 'color theme'); n(c.iconThemes, 'icon theme');
    if (c.snippets?.length) uses.push('snippets');
    if (c.languages?.some(l => l.configuration) || c.grammars?.length) uses.push('language support');
    n(c.commands, 'command');
    const code = !!(pkg && (pkg.main || pkg.browser)), id = info ? `${info.namespace}.${info.name}` : '', native = ExtRuntime.isNative(id);
    const plats = Object.keys(info?.downloads || {}), desktop = code && !native && plats.length > 0 && !plats.includes('universal') && !plats.includes('web');
    const pack = pkg?.extensionPack || [], notes = [];
    if (native) notes.push(LiveServer.available ? 'Go Live opens your page in Chrome with Barn IDE\u2019s own web server, and reloads it when you save.' : 'It normally starts a web server, which a web page can\u2019t do, so its buttons open Barn IDE\u2019s own Live Preview instead.');
    else if (code) notes.push('Its code runs in a protected space: it can read and change the open project and use the internet, but it can\u2019t see your saved keys.');
    if (desktop) notes.push('It includes programs made for Windows, Mac or Linux. Those can\u2019t run on a tablet, so parts of it won\u2019t work.');
    if (c.debuggers?.length) notes.push('Its debugger can\u2019t run here.');
    if (c.customEditors?.length || c.notebooks?.length) notes.push('Its special editors aren\u2019t supported yet.');
    if (code && !native && [pkg.browser || pkg.main].some(m => /\.mjs$/.test(m) || (pkg.type === 'module' && !/\.cjs$/.test(m)))) notes.push('It is written as an ES module, which may not start here yet.');
    return { uses, code, native, pack, notes, level: notes.length > (code || native ? 1 : 0) ? 'partial' : 'full' };
  }
  const levelText = { full: 'Can be installed in Barn IDE', partial: 'Can be installed, with some limits' };

  /* ---------- color themes ---------- */
  const SCOPE = [ // TextMate scopes → Monaco token names (first match wins, most specific first)
    [/^comment/, ['comment']], [/^string\.regexp/, ['regexp']], [/^string/, ['string', 'attribute.value']], [/^constant\.numeric/, ['number']],
    [/^constant\.language|^constant\.character|^support\.constant/, ['keyword.constant', 'constant']],
    [/^keyword\.operator/, ['operator', 'delimiter']], [/^keyword|^storage/, ['keyword']],
    [/^entity\.name\.tag/, ['tag']], [/^entity\.other\.attribute-name/, ['attribute.name']],
    [/^entity\.name\.type|^entity\.name\.class|^support\.type|^support\.class|^storage\.type/, ['type', 'type.identifier']],
    [/^entity\.name\.function|^support\.function|^meta\.function-call/, ['function', 'predefined']],
    [/^variable\.parameter/, ['variable.parameter']], [/^variable|^meta\.definition\.variable/, ['variable', 'identifier']],
    [/^punctuation\.definition\.tag/, ['delimiter.html', 'tag.delimiter']], [/^punctuation/, ['delimiter']],
    [/^markup\.heading/, ['keyword.md']], [/^markup\.bold/, ['strong']], [/^markup\.italic/, ['emphasis']], [/^invalid/, ['invalid']]
  ];
  const hex = c => typeof c === 'string' && /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(c) ? (c.length <= 5 ? '#' + c.slice(1).split('').map(x => x + x).join('') : c) : null;
  async function readTheme(read, path, depth = 0) {
    const t = jsonc(await read(path));
    if (t.include && depth < 4) {
      const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
      const parent = await readTheme(read, (dir + t.include).replace(/\/\.\//g, '/'), depth + 1);
      return { colors: { ...parent.colors, ...t.colors }, tokenColors: [...(parent.tokenColors || []), ...(Array.isArray(t.tokenColors) ? t.tokenColors : [])], type: t.type || parent.type };
    }
    let tc = t.tokenColors;
    if (typeof tc === 'string') { const dir = path.slice(0, path.lastIndexOf('/') + 1); try { tc = (jsonc(await read(dir + tc))).settings || []; } catch { tc = []; } }
    return { colors: t.colors || {}, tokenColors: Array.isArray(tc) ? tc : [], type: t.type };
  }
  /* token name for a TextMate scope stack (syntax coloring from extensions) */
  function scopeToken(scopes) { for (let i = scopes.length; i-- > 0;) for (const [re, t] of SCOPE) if (re.test(scopes[i])) return t[0]; return ''; }
  function toMonaco(t, uiTheme) {
    const base = uiTheme === 'vs' || t.type === 'light' ? 'vs' : uiTheme === 'hc-light' ? 'hc-light' : uiTheme === 'hc-black' || t.type === 'hc' ? 'hc-black' : 'vs-dark';
    const rules = [], seen = new Set();
    for (const tc of t.tokenColors) {
      const st = tc.settings || {};
      if (!tc.scope) { if (st.foreground && hex(st.foreground)) rules.unshift({ token: '', foreground: hex(st.foreground).slice(1, 7) }); continue; }
      const scopes = (Array.isArray(tc.scope) ? tc.scope : String(tc.scope).split(',')).map(s => s.trim().split(/\s+/).pop());
      for (const sc of scopes) for (const [re, toks] of SCOPE) if (re.test(sc)) {
        for (const tok of toks) { if (seen.has(tok)) continue; seen.add(tok);
          const r = { token: tok }; if (hex(st.foreground)) r.foreground = hex(st.foreground).slice(1, 7);
          if (st.fontStyle) r.fontStyle = String(st.fontStyle).replace(/strikethrough/, '').trim();
          if (r.foreground || r.fontStyle) rules.push(r); }
        break;
      }
    }
    const colors = {};
    for (const [k, v] of Object.entries(t.colors || {})) if (hex(v) && /^(editor|editorCursor|editorLineNumber|editorGutter|editorIndentGuide|editorWhitespace|editorBracket|editorSuggestWidget|editorWidget|editorHoverWidget|minimap|scrollbarSlider|diffEditor|editorError|editorWarning|editorOverviewRuler|editorStickyScroll|list|input|dropdown|focusBorder|foreground|widget)/.test(k)) colors[k] = hex(v);
    return { base, inherit: true, rules, colors };
  }
  /* workbench colors → Barn IDE's CSS variables */
  function toVars(c, light) {
    const g = (...ks) => { for (const k of ks) if (hex(c[k])) return hex(c[k]).slice(0, 7); return null; };
    const v = {
      '--bg': g('sideBar.background', 'activityBar.background', 'editor.background'),
      '--bg2': g('editor.background'),
      '--bg3': g('editorWidget.background', 'dropdown.background', 'quickInput.background', 'menu.background', 'sideBar.background'),
      '--bg4': g('input.background', 'badge.background', 'button.secondaryBackground', 'editorWidget.background'),
      '--hover': g('list.hoverBackground', 'toolbar.hoverBackground'),
      '--sel': g('list.activeSelectionBackground', 'list.inactiveSelectionBackground', 'editor.selectionBackground'),
      '--line': g('sideBar.border', 'panel.border', 'editorGroup.border', 'contrastBorder', 'widget.border'),
      '--ink': g('sideBar.foreground', 'foreground', 'editor.foreground'),
      '--ink2': g('descriptionForeground', 'tab.inactiveForeground', 'sideBarSectionHeader.foreground'),
      '--ink3': g('editorLineNumber.foreground', 'disabledForeground'),
      '--white': g('editor.foreground', 'foreground'),
      '--accent': g('focusBorder', 'button.background', 'activityBarBadge.background', 'progressBar.background')
    };
    for (const k of Object.keys(v)) if (!v[k]) delete v[k];
    if (!v['--bg']) v['--bg'] = light ? '#f3f3f3' : '#181818';
    return v;
  }
  function registerTheme(th) {
    IDE.registerTheme(th.label, { mon: th.monId, css: th.light ? 'light' : 'dark', bar: th.vars['--bg'] || (th.light ? '#ffffff' : '#181818'), vars: th.vars, def: th.monaco, ext: th.ext });
  }

  /* ---------- snippets + languages ---------- */
  function registerSnippets(ext) {
    if (typeof monaco === 'undefined' || !ext.snippets) return;
    for (const sn of ext.snippets) {
      const langs = sn.language === '*' || !sn.language ? monaco.languages.getLanguages().map(l => l.id) : [sn.language];
      for (const lang of langs) snippetSubs.push({ ext: ext.id, d: monaco.languages.registerCompletionItemProvider(lang, {
        provideCompletionItems(model, pos) {
          const w = model.getWordUntilPosition(pos);
          const range = { startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: w.startColumn, endColumn: w.endColumn };
          return { suggestions: sn.items.map(it => ({ label: it.prefix, kind: monaco.languages.CompletionItemKind.Snippet, detail: `${it.name} (${ext.displayName})`, documentation: it.description || it.body,
            insertText: it.body, insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range })) };
        }
      }) });
    }
  }
  function registerLanguages(ext) {
    if (typeof monaco === 'undefined' || !ext.languages) return;
    const known = new Set(monaco.languages.getLanguages().map(l => l.id));
    for (const l of ext.languages) {
      if (!known.has(l.id)) monaco.languages.register({ id: l.id, extensions: l.extensions || [], aliases: l.aliases || [], filenames: l.filenames || [] });
      if (l.config) try {
        const c = l.config, conf = {};
        if (c.comments) conf.comments = c.comments;
        if (c.brackets) conf.brackets = c.brackets;
        const pairs = a => (a || []).map(p => Array.isArray(p) ? { open: p[0], close: p[1] } : p);
        if (c.autoClosingPairs) conf.autoClosingPairs = pairs(c.autoClosingPairs);
        if (c.surroundingPairs) conf.surroundingPairs = pairs(c.surroundingPairs);
        if (!known.has(l.id)) monaco.languages.setLanguageConfiguration(l.id, conf);
      } catch {}
    }
  }
  function unregister(id) {
    ExtRuntime.remove(id);
    snippetSubs = snippetSubs.filter(s => { if (s.ext === id) { try { s.d.dispose(); } catch {} return false; } return true; });
    IDE.unregisterThemes(id);
  }
  function activate(ext) {
    if (ext.disabled) return;
    (ext.themes || []).forEach(registerTheme);
    registerSnippets(ext);
    registerLanguages(ext);
    if (ready) ExtRuntime.add(ext);
  }

  /* ---------- install / uninstall ---------- */
  const TRUST = 'barn.trustedPublishers';
  const trusted = () => { try { return JSON.parse(localStorage.getItem(TRUST)) || []; } catch { return []; } };
  async function askTrust(info) {
    const list = trusted(), ns = info.namespace.toLowerCase(); if (list.includes(ns)) return true;
    const r = await IDE.dialog({ title: `Trust the publisher "${info.namespaceDisplayName || info.namespace}"?`, text: `${info.displayName || info.name} runs its own code. It can read and change files in the project you have open and use the internet. It can't see your saved GitHub or Anthropic keys. Only install extensions from publishers you trust.`,
      buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Trust & Install', value: 'ok', primary: true }] });
    if (!r || r.btn !== 'ok') return false;
    try { localStorage.setItem(TRUST, JSON.stringify([...list, ns])); } catch {}
    return true;
  }
  async function install(ns, name, part = false) {
    const id = `${ns}.${name}`;
    if (busy.has(id)) return;
    busy.add(id); draw();
    try {
      const info = await detail(ns, name);
      let pkg = info.files.manifest ? await getJSON(info.files.manifest) : null;
      if ((!pkg || ((pkg.main || pkg.browser) && !ExtRuntime.isNative(id))) && !await askTrust(info)) return;
      const { buf } = await downloadPackage(info), zip = await JSZip.loadAsync(buf), read = zipReader(zip);
      pkg = jsonc(await read('package.json'));
      let nls = {}; try { nls = jsonc(await read('package.nls.json')); } catch {}
      pkg = translate(pkg, nls);
      const sup = support(pkg, info), c = pkg.contributes || {};
      const ext = { id, namespace: ns, name, version: info.version, displayName: info.displayName || name, description: info.description || '', publisher: info.namespaceDisplayName || ns,
        icon: info.files.icon || '', uses: sup.uses, level: sup.level, themes: [], snippets: [], languages: [], installedAt: Date.now() };
      /* only the parts of package.json that are used later */
      const keep = ['name', 'publisher', 'version', 'displayName', 'description', 'main', 'browser', 'type', 'engines', 'activationEvents', 'extensionDependencies', 'extensionPack', 'extensionKind', 'enabledApiProposals', 'l10n', 'aiKey', 'repository', 'homepage', 'bugs', 'license'];
      ext.manifest = { ...Object.fromEntries(keep.filter(k => k in pkg).map(k => [k, pkg[k]])), contributes: c };
      for (const t of c.themes || []) {
        try {
          const raw = await readTheme(read, t.path);
          const light = (t.uiTheme === 'vs' || t.uiTheme === 'hc-light' || raw.type === 'light');
          const label = t.label || t.id || name;
          ext.themes.push({ ext: id, label, light, monId: 'ext-' + (id + '-' + label).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60), monaco: toMonaco(raw, t.uiTheme), vars: toVars(raw.colors || {}, light) });
        } catch (e) { console.warn('theme', t.path, e); }
      }
      for (const s of c.snippets || []) {
        try {
          const o = jsonc(await read(s.path)), items = [];
          for (const [nm, v] of Object.entries(o || {})) {
            if (!v || !v.body) continue;
            for (const prefix of [].concat(v.prefix || nm)) items.push({ name: nm, prefix, body: [].concat(v.body).join('\n'), description: [].concat(v.description || '').join(' ') });
          }
          if (items.length) ext.snippets.push({ language: s.language, items: items.slice(0, 600) });
        } catch (e) { console.warn('snippets', s.path, e); }
      }
      for (const l of c.languages || []) {
        let config = null;
        if (l.configuration) try { config = jsonc(await read(l.configuration)); } catch {}
        ext.languages.push({ id: l.id, extensions: l.extensions, aliases: l.aliases, filenames: l.filenames, config });
      }
      await ExtRuntime.savePackage(id, buf);
      unregister(id);
      const old = installed[id]; installed[id] = ext;
      if (!await save()) { if (old) installed[id] = old; else { delete installed[id]; await ExtRuntime.dropPackage(id).catch(() => {}); } return; }
      activate(ext);
      for (const d of [...(pkg.extensionDependencies || []), ...sup.pack]) {
        const [dn, ...r] = d.split('.'); if (Object.keys(installed).some(k => k.toLowerCase() === d.toLowerCase()) || /^vscode\./.test(d)) continue;
        await install(dn, r.join('.'), true);
      }
      if (part) return;
      IDE.toast(`Installed ${ext.displayName}`, 'ok');
      if (ext.themes.length) offerTheme(ext); else if (c.iconThemes?.length) offerIcons(ext, c.iconThemes);
    } catch (e) {
      const msg = /Failed to fetch|NetworkError|Load failed/i.test(e.message) ? 'Could not reach Open VSX. Check your internet connection.' : e.message;
      IDE.toast((part ? name + ': ' : '') + msg, 'err', 6000);
    } finally { busy.delete(id); draw(); }
  }
  async function offerIcons(ext, list) {
    const r = await IDE.dialog({ title: 'File icon theme installed', text: `Use the file icons from ${ext.displayName} now?`, buttons: [{ label: 'Not now', value: 'no' }, { label: 'Use icons', value: 'ok', primary: true }] });
    if (r && r.btn === 'ok') Settings.set('workbench.iconTheme', list[0].id);
  }
  async function offerTheme(ext) {
    const r = await IDE.dialog({ title: 'Color theme installed', text: `${ext.displayName} added ${ext.themes.length === 1 ? 'a color theme' : ext.themes.length + ' color themes'}. Use it now?`,
      fields: ext.themes.length > 1 ? [{ id: 't', type: 'select', label: 'Theme', options: ext.themes.map(t => [t.label, t.label]), value: ext.themes[0].label }] : [],
      buttons: [{ label: 'Not now', value: 'no' }, { label: 'Use theme', value: 'ok', primary: true }] });
    if (r && r.btn === 'ok') Settings.set('workbench.colorTheme', (r.v && r.v.t) || ext.themes[0].label);
  }
  function uninstall(id) {
    const ext = installed[id]; if (!ext) return;
    if ((ext.themes || []).some(t => t.label === Settings.get('workbench.colorTheme'))) Settings.reset('workbench.colorTheme');
    unregister(id);
    delete installed[id]; save(); ExtRuntime.dropPackage(id).catch(() => {}); draw();
    IDE.toast(`Uninstalled ${ext.displayName}`, 'ok');
  }
  function toggle(id) {
    const ext = installed[id]; if (!ext) return;
    ext.disabled = !ext.disabled; save();
    if (ext.disabled) { if ((ext.themes || []).some(t => t.label === Settings.get('workbench.colorTheme'))) Settings.reset('workbench.colorTheme'); unregister(id); }
    else activate(ext);
    draw();
  }

  /* ---------- side bar view ---------- */
  function state(ext) {
    if (!ext.manifest) return ['warn', 'Update to turn on its code'];
    const e = ExtRuntime.errorOf(ext.id); if (e) return ['bad', 'Couldn\u2019t start']; const s = ExtRuntime.status(ext.id);
    return ['ok', s === 'running' ? 'Running' : s === 'starting' ? 'Starting\u2026' : ext.uses[0] || 'Installed'];
  }
  function row(x, inst) {
    const id = idOf(x), ext = installed[id], icon = inst ? ext.icon : x.files?.icon;
    const st = inst && !ext.disabled ? state(ext) : null, btn = busy.has(id) ? '<button class="btn sm" disabled><i class="codicon codicon-loading codicon-modifier-spin"></i></button>'
      : ext ? `<button class="i" data-x="menu" data-id="${esc(id)}" title="Manage"><i class="codicon codicon-gear"></i></button>`
      : `<button class="btn sm primary" data-x="install" data-ns="${esc(x.namespace)}" data-n="${esc(x.name)}">Install</button>`;
    return `<div class="ext-row${ext?.disabled ? ' off' : ''}" data-x="open" data-ns="${esc(x.namespace)}" data-n="${esc(x.name)}">
      <div class="ext-ic">${icon ? `<img src="${esc(icon)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('i'),{className:'codicon codicon-extensions'}))">` : '<i class="codicon codicon-extensions"></i>'}</div>
      <div class="ext-main"><div class="ext-t"><b>${esc(x.displayName || x.name)}</b>${inst ? '' : `<span class="ext-dl"><i class="codicon codicon-cloud-download"></i>${num(x.downloadCount)}</span>`}</div>
        <div class="ext-d">${esc(x.description || '')}</div>
        <div class="ext-p"><span>${esc(x.publisher || x.namespaceDisplayName || x.namespace)}</span>${inst ? `<span class="ext-tag ${st ? st[0] : ''}">${st ? esc(st[1]) : 'Disabled'}</span>` : ''}<span class="grow"></span>${btn}</div></div></div>`;
  }
  function draw() {
    if (!host) return;
    const list = Object.values(installed).sort((a, b) => a.displayName.localeCompare(b.displayName));
    const res = query ? results : popular;
    let h = `<div class="ext-sec"><button class="ext-sh" data-x="fold" data-s="inst"><i class="codicon codicon-chevron-down"></i>Installed<span class="ext-n">${list.length}</span></button>
      ${list.length ? list.map(e => row(e, true)).join('') : '<p class="ext-empty">No extensions yet. Search Open VSX to add one.</p>'}</div>`;
    h += `<div class="ext-sec"><button class="ext-sh" data-x="fold" data-s="res"><i class="codicon codicon-chevron-down"></i>${query ? 'Search results' : 'Popular on Open VSX'}${res && !res.error ? `<span class="ext-n">${num(res.totalSize)}</span>` : ''}</button>
      ${res === null ? '<p class="ext-empty"><i class="codicon codicon-loading codicon-modifier-spin"></i> Loading…</p>'
        : res.error ? `<p class="ext-empty err">${esc(res.error)} <a data-x="retry">Try again</a></p>`
        : res.extensions.length ? res.extensions.map(x => row(x, false)).join('') : '<p class="ext-empty">No extensions found.</p>'}</div>`;
    $('.ext-list', host).innerHTML = h;
  }
  async function runSearch() {
    const my = ++gen, q = query;
    if (q) results = null; draw();
    try {
      const r = await search(q, q ? '' : 'downloadCount');
      if (my !== gen) return;
      if (q) results = r; else popular = r;
    } catch (e) {
      if (my !== gen) return;
      const err = { error: /fetch|Network|Load failed/i.test(e.message) ? 'Could not reach Open VSX.' : e.message, extensions: [] };
      if (q) results = err; else popular = err;
    }
    draw();
  }
  function mount(el) {
    host = el;
    host.innerHTML = `<div class="ext-search"><i class="codicon codicon-search"></i><input placeholder="Search Open VSX" spellcheck="false" autocapitalize="off"><button class="i" data-x="filter" title="Filters"><i class="codicon codicon-filter"></i></button></div>
      <div class="ext-list"></div>`;
    const input = $('input', host);
    input.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { query = input.value.trim(); runSearch(); }, 350); });
    host.addEventListener('click', e => {
      const t = e.target.closest('[data-x]'); if (!t) return;
      const a = t.dataset.x;
      if (a !== 'open') e.stopPropagation();
      if (a === 'install') install(t.dataset.ns, t.dataset.n);
      else if (a === 'retry') runSearch();
      else if (a === 'fold') t.parentNode.classList.toggle('folded');
      else if (a === 'filter') IDE.menu(t, ['Themes', 'Snippets', 'Programming Languages', 'Keymaps', 'Formatters', 'Linters'].map(c => ({ label: c, run: () => { input.value = c === 'Themes' ? 'theme' : c.toLowerCase(); query = input.value; runSearch(); } })));
      else if (a === 'menu') manage(t, t.dataset.id);
      else if (a === 'open') openDetail(t.dataset.ns, t.dataset.n);
    });
    draw();
    if (!popular) runSearch();
  }
  function manage(anchor, id) {
    const ext = installed[id]; if (!ext) return;
    IDE.menu(anchor, [
      ...(ext.themes?.length && !ext.disabled ? ext.themes.map(t => ({ label: `Use theme: ${t.label}`, run: () => Settings.set('workbench.colorTheme', t.label) })) : []),
      ...(ext.manifest?.contributes?.iconThemes && !ext.disabled ? ext.manifest.contributes.iconThemes.map(t => ({ label: `Use icons: ${t.label || t.id}`, run: () => Settings.set('workbench.iconTheme', t.id) })) : []),
      ...(ext.manifest?.contributes?.configuration ? [{ label: 'Extension Settings', run: () => IDE.openSettings([].concat(ext.manifest.contributes.configuration).flatMap(c => Object.keys(c.properties || {}))[0]?.split('.')[0] || ext.displayName) }] : []),
      ...(ext.manifest?.main || ext.manifest?.browser ? [{ label: 'Show Output', run: () => ExtRuntime.showOutput(id) }] : []),
      { label: ext.disabled ? 'Enable' : 'Disable', run: () => toggle(id) },
      { label: ext.manifest ? 'Check for update' : 'Update', run: () => install(ext.namespace, ext.name) },
      '-', { label: 'Uninstall', run: () => uninstall(id) }
    ]);
  }

  /* ---------- details window ---------- */
  function md(t) {
    const lines = String(t || '').replace(/\r/g, '').split('\n'); let h = '', inCode = false, list = false;
    const inline = s => esc(s).replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (m, a, u) => /^https:/.test(u) ? `<img src="${u}" alt="${a}">` : '').replace(/\[([^\]]+)\]\((https?:[^)\s]+)[^)]*\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|\W)\*([^*]+)\*/g, '$1<i>$2</i>');
    for (const l of lines) {
      if (/^```/.test(l)) { h += inCode ? '</code></pre>' : '<pre><code>'; inCode = !inCode; continue; }
      if (inCode) { h += esc(l) + '\n'; continue; }
      if (/^\s*[-*+]\s+/.test(l)) { if (!list) { h += '<ul>'; list = true; } h += `<li>${inline(l.replace(/^\s*[-*+]\s+/, ''))}</li>`; continue; }
      if (list) { h += '</ul>'; list = false; }
      const m = /^(#{1,4})\s+(.*)/.exec(l);
      if (m) h += `<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`;
      else if (/^<\/?\w/.test(l.trim())) h += l.trim().startsWith('<img') ? inline(l.replace(/<img[^>]*src="(https:[^"]+)"[^>]*>/g, '![]($1)')) : '';
      else if (l.trim()) h += `<p>${inline(l)}</p>`;
    }
    return h + (list ? '</ul>' : '') + (inCode ? '</code></pre>' : '');
  }
  async function openDetail(ns, name) {
    const id = `${ns}.${name}`;
    const wrap = document.createElement('div');
    wrap.className = 'upd-wrap';
    wrap.innerHTML = `<div class="upd ext-box"><div class="ext-dhead"><p class="ext-empty"><i class="codicon codicon-loading codicon-modifier-spin"></i> Loading ${esc(id)}…</p></div></div>`;
    document.body.appendChild(wrap);
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-x="close"]')) close(); });
    try {
      const info = await detail(ns, name);
      const pkg = info.files.manifest ? await getJSON(info.files.manifest).catch(() => null) : null;
      const sup = support(pkg, info);
      let readme = '';
      if (info.files.readme) try { readme = await (await fetch(info.files.readme)).text(); } catch {}
      const inst = installed[id];
      const box = $('.ext-box', wrap);
      box.innerHTML = `<div class="ext-dhead">
          <div class="ext-big">${info.files.icon ? `<img src="${esc(info.files.icon)}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('i'),{className:'codicon codicon-extensions'}))">` : '<i class="codicon codicon-extensions"></i>'}</div>
          <div class="ext-dmain"><h2>${esc(info.displayName || name)}</h2>
            <div class="ext-meta"><span>${esc(info.namespaceDisplayName || ns)}</span>${info.verified ? '<i class="codicon codicon-verified-filled" title="Verified publisher"></i>' : ''}<span><i class="codicon codicon-cloud-download"></i> ${num(info.downloadCount)}</span>${info.averageRating ? `<span><i class="codicon codicon-star-full"></i> ${(+info.averageRating).toFixed(1)}</span>` : ''}<span>v${esc(info.version)}</span>${info.license ? `<span>${esc(info.license)}</span>` : ''}</div>
            <p class="ext-desc">${esc(info.description || '')}</p>
            <div class="ext-acts">${inst ? `<button class="btn" data-d="manage">Manage</button><button class="btn" data-d="uninstall">Uninstall</button>${inst.manifest ? '' : '<button class="btn primary" data-d="install">Update</button>'}` : '<button class="btn primary" data-d="install">Install</button>'}
              ${info.repository ? `<a class="btn" href="${esc(String(info.repository).replace(/^git\+/, '').replace(/\.git$/, ''))}" target="_blank" rel="noopener">Repository</a>` : ''}</div></div>
          <button class="us-x" data-x="close" title="Close"><i class="codicon codicon-close"></i></button></div>
        ${ExtRuntime.errorOf(id) ? `<div class="ext-sup bad"><i class="codicon codicon-error"></i><div><b>It couldn\u2019t start</b><span>${esc(ExtRuntime.errorOf(id))}</span></div></div>` : ''}
        <div class="ext-sup ${sup.level}"><i class="codicon codicon-${sup.level === 'full' ? 'pass-filled' : 'info'}"></i><div><b>${levelText[sup.level]}</b>
          <span>${sup.pack.length ? `Installs ${sup.pack.length} extensions. ` : ''}${sup.uses.length ? 'Adds ' + esc(sup.uses.join(', ')) + '. ' : ''}${esc(sup.notes.join(' '))}</span></div></div>
        <div class="ext-tabs">${(info.categories || []).map(c => `<span class="ext-tag">${esc(c)}</span>`).join('')}</div>
        <div class="ext-readme">${readme ? md(readme) : `<p class="muted">${esc(info.description || 'No details.')}</p>`}</div>`;
      box.addEventListener('click', async e => {
        const b = e.target.closest('[data-d]'); if (!b) return;
        if (b.dataset.d === 'install') { b.disabled = true; b.textContent = 'Installing…'; await install(ns, name); close(); }
        else if (b.dataset.d === 'uninstall') { uninstall(id); close(); }
        else if (b.dataset.d === 'manage') manage(b, id);
      });
    } catch (e) {
      $('.ext-box', wrap).innerHTML = `<div class="ext-dhead"><p class="ext-empty err">Could not load this extension: ${esc(e.message)}</p><button class="us-x" data-x="close"><i class="codicon codicon-close"></i></button></div>`;
    }
  }

  async function init() {
    installed = await load();
    for (const ext of Object.values(installed)) try { activate(ext); } catch (e) { console.warn('extension', ext.id, e); }
    const cur = Settings.get('workbench.colorTheme');
    if (Object.values(installed).some(x => !x.disabled && (x.themes || []).some(t => t.label === cur))) IDE.applyTheme();
    ready = true; ExtRuntime.init(Object.values(installed)); draw();
  }
  return { init, mount, install, uninstall, scopeToken, redraw: draw, get installed() { return installed; } };
})();
