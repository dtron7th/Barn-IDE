/* Barn IDE extension host. Runs inside a worker, inside a sandboxed frame, so an extension can't reach
   Barn IDE's page, keys or tokens: everything goes through the messages below.
   One worker per extension. The same file also runs an extension's helper programs (language servers). */
import JSZip from 'jszip';
import { Disk, makeNode, Buffer, path } from './node.js';
import * as T from './types.js';
import { globRe } from './glob.js';
import { builtinLanguages } from './languages.js';

const { Uri, Position, Range, Selection, EventEmitter, Disposable } = T;
const hostUrl = () => self.__barnHostUrl;
const RealWorker = self.Worker;
let disk = new Disk(), node = null, port = null, seq = 0, extId = '', extRoot = '';
const waiting = new Map(), children = new Set();
const post = (m, tr) => port.postMessage(m, tr || []);
const call = (m, ...a) => new Promise((res, rej) => { const id = ++seq; waiting.set(id, { res, rej }); post({ id, m, a: a.map(plain) }); });
const tell = (m, ...a) => post({ m, a: a.map(plain) });

/* API objects → plain data for postMessage */
function plain(v, d = 0) {
  if (v === undefined || v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'function' || typeof v === 'symbol') return undefined;
  if (typeof v === 'bigint') return Number(v);
  if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return v;
  if (typeof v.then === 'function') return undefined;
  if (v instanceof Uri || (v.scheme && typeof v.with === 'function' && v.path !== undefined)) return { $uri: v.toString() };
  if (v instanceof T.ThemeIcon) return { $icon: v.id, color: v.color?.id };
  if (v instanceof T.ThemeColor) return { $color: v.id };
  if (v instanceof Error) return { $error: v.message };
  if (v instanceof RegExp) return { $re: v.source, f: v.flags };
  if (d > 40) return undefined;
  if (Array.isArray(v)) return v.map(x => plain(x, d + 1));
  if (Range.isRange(v) && v instanceof Range) return { start: { ...v.start }, end: { ...v.end } };
  const o = {}; for (const k of Object.keys(v)) { const x = plain(v[k], d + 1); if (x !== undefined) o[k] = x; } return o;
}
function revive(v) {
  if (!v || typeof v !== 'object') return v;
  if (v.$uri) return Uri.parse(v.$uri);
  if (v.$sel) return new Selection(...v.$sel); if (v.$range) return new Range(...v.$range); if (v.$pos) return new Position(...v.$pos);
  if (v.$tree) return trees.get(v.$tree)?.items.get(v.h);
  if (Array.isArray(v)) return v.map(revive);
  if (v instanceof Uint8Array || v instanceof ArrayBuffer) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]));
}
const log = (level, a) => tell('log', level, a.map(x => x instanceof Error ? x.stack || x.message : typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()).join(' '));

/* ---------- helper programs (child processes, worker threads) ---------- */
function spawnWorker(o) {
  const w = new RealWorker(hostUrl());
  const files = [...disk.f].filter(([p]) => p.startsWith('/workspace/') || p.startsWith(extRoot + '/') || p.startsWith('/tmp/'));
  w.postMessage({ t: 'program', files, extRoot, src: hostUrl(), ...o, cwd: o.cwd ? String(o.cwd.fsPath || o.cwd) : undefined });
  children.add(w); const term = w.terminate.bind(w); w.terminate = () => { children.delete(w); term(); };
  return w;
}
function program(d) {
  const { file, args, env, cwd, thread } = d; extRoot = d.extRoot; self.__barnHostUrl = d.src;
  for (const [p, data] of d.files) disk.put(p, data);
  const out = t => s => self.postMessage({ t, s });
  node = makeNode({ disk, env, argv: [file, ...args], cwd: cwd || '/workspace', stdout: out('out'), stderr: out('err'), spawnWorker, onExit: c => self.postMessage({ t: 'exit', code: c }) });
  const p = node.process; console.log = console.info = (...a) => p.stdout.write(a.join(' ') + '\n'); console.error = console.warn = (...a) => p.stderr.write(a.map(x => x?.stack || x).join(' ') + '\n');
  let ipc = m => p.emit('message', m);
  if (thread) { const pp = Object.assign(new node.builtin.events(), { postMessage: m => self.postMessage({ t: 'ipc', m }), close() {}, ref() {}, unref() {}, start() {} }); Object.assign(node.builtin.worker_threads, { isMainThread: false, parentPort: pp, workerData: d.workerData, threadId: 1 }); ipc = m => pp.emit('message', m); }
  else { p.connected = true; p.send = (m, ...a) => { self.postMessage({ t: 'ipc', m }); const cb = a.find(x => typeof x === 'function'); cb && queueMicrotask(() => cb(null)); return true; }; p.disconnect = () => {}; }
  self.onmessage = e => { const m = e.data; if (m.t === 'ipc') ipc(m.m); else if (m.t === 'in') p.stdin.write(m.s); else if (m.t === 'fs') { m.op === 'put' ? disk.put(m.p, m.d) : disk.drop(m.p); } };
  try { if (d.code != null) node.run({ exports: {}, id: file }, d.code, '/tmp/eval.js'); else node.load(node.resolve(file, '/')); } catch (e) { self.postMessage({ t: 'fail', s: e.stack || String(e) }); }
}

/* ---------- documents and editors ---------- */
const docs = new Map(), WORD = /(-?\d*\.\d\w*)|([^`~!@#%^&*()\-=+[{\]}\\|;:'",.<>/?\s]+)/g;
class TextDocument {
  constructor(d) { this.uri = Uri.parse(d.uri); this.languageId = d.lang; this.version = d.version || 1; this.isDirty = !!d.dirty; this.isClosed = false; this.eol = /\r\n/.test(d.text) ? 2 : 1; this._t = d.text; this._l = null; Object.defineProperty(this, '_l', { enumerable: false, writable: true }); }
  get fileName() { return this.uri.fsPath; } get isUntitled() { return this.uri.scheme === 'untitled'; } get encoding() { return 'utf8'; } get notebook() { return undefined; }
  get lines() { if (!this._l) { const o = [0]; for (let i = 0; i < this._t.length; i++) if (this._t.charCodeAt(i) === 10) o.push(i + 1); this._l = o; } return this._l; }
  get lineCount() { return this.lines.length; }
  _line(n) { const s = this.lines[n], e = n + 1 < this.lines.length ? this.lines[n + 1] - 1 : this._t.length; return this._t.slice(s, this._t[e - 1] === '\r' && e > s ? e - 1 : e); }
  lineAt(n) { if (typeof n === 'object') n = n.line; if (n < 0 || n >= this.lineCount) throw new Error('Illegal value for `line`'); const text = this._line(n), f = /^\s*/.exec(text)[0].length, last = n + 1 >= this.lineCount; return { lineNumber: n, text, range: new Range(n, 0, n, text.length), rangeIncludingLineBreak: last ? new Range(n, 0, n, text.length) : new Range(n, 0, n + 1, 0), firstNonWhitespaceCharacterIndex: f, isEmptyOrWhitespace: f === text.length }; }
  getText(r) { return r ? this._t.slice(this.offsetAt(r.start), this.offsetAt(r.end)) : this._t; }
  offsetAt(p) { p = this.validatePosition(p); return this.lines[p.line] + p.character; }
  positionAt(o) { o = Math.max(0, Math.min(o, this._t.length)); const L = this.lines; let a = 0, b = L.length - 1; while (a < b) { const m = a + b + 1 >> 1; L[m] <= o ? a = m : b = m - 1; } return new Position(a, Math.min(o - L[a], this._line(a).length)); }
  validatePosition(p) { let l = p.line, c = p.character; if (l < 0) { l = 0; c = 0; } else if (l >= this.lineCount) { l = this.lineCount - 1; c = Infinity; } return new Position(l, Math.max(0, Math.min(c, this._line(l).length))); }
  validateRange(r) { return new Range(this.validatePosition(r.start), this.validatePosition(r.end)); }
  getWordRangeAtPosition(p, re) { p = this.validatePosition(p); const t = this._line(p.line); re = new RegExp((re || WORD).source, ((re || WORD).flags.replace(/[gy]/g, '')) + 'g'); let m; while ((m = re.exec(t))) { if (!m[0]) { re.lastIndex++; continue; } if (m.index > p.character) break; if (m.index + m[0].length >= p.character) return new Range(p.line, m.index, p.line, m.index + m[0].length); } }
  save() { return call('doc.save', this.uri); }
  toJSON() { return { uri: this.uri }; }
}
const setText = (d, t) => { d._t = t; d._l = null; };
const ev = {}; const event = n => (ev[n] ||= new EventEmitter()).event; const fire = (n, e) => ev[n]?.fire(e);
class TextEditor {
  constructor(doc, s) { this.document = doc; this._s = s.sel.map(x => new Selection(...x)); this.visibleRanges = [new Range(...(s.vis || [0, 0, 0, 0]))]; this._o = { ...s.opt }; this.viewColumn = 1; }
  get selections() { return this._s; } set selections(v) { this._s = v; tell('ed.select', this.document.uri, v.map(x => [x.anchor.line, x.anchor.character, x.active.line, x.active.character])); }
  get selection() { return this._s[0]; } set selection(v) { this.selections = [v]; }
  get options() { const o = this._o, u = this.document.uri; return { get tabSize() { return o.tabSize; }, set tabSize(v) { o.tabSize = v; tell('ed.options', u, { tabSize: v }); }, get insertSpaces() { return o.insertSpaces; }, set insertSpaces(v) { o.insertSpaces = v; tell('ed.options', u, { insertSpaces: v }); }, cursorStyle: 1, lineNumbers: 1, indentSize: o.tabSize }; }
  set options(v) { Object.assign(this._o, v); tell('ed.options', this.document.uri, v); }
  async edit(f) { const es = []; f({ replace: (r, t) => es.push(T.TextEdit.replace(Position.isPosition(r) ? new Range(r, r) : r, t)), insert: (p, t) => es.push(T.TextEdit.insert(p, t)), delete: r => es.push(T.TextEdit.delete(r)), setEndOfLine() {} }); return es.length ? call('ed.edit', this.document.uri, es.map(edit)) : true; }
  insertSnippet(s, at) { const a = at ? (Array.isArray(at) ? at : [at]).map(x => Range.isRange(x) ? x : new Range(x, x)) : null; return call('ed.snippet', this.document.uri, typeof s === 'string' ? s : s.value, a && a.map(R)); }
  setDecorations(t, rs) { tell('deco.set', this.document.uri, t.key, (rs || []).map(x => Range.isRange(x) ? { r: R(x) } : { r: R(x.range), hover: x.hoverMessage && md([].concat(x.hoverMessage)), o: style(x.renderOptions) })); }
  revealRange(r, k = 0) { tell('ed.reveal', this.document.uri, R(r), k); } show() {} hide() {}
}
let active = null;
const tabOf = d => ({ label: path.basename(d.fileName), input: new T.TabInputText(d.uri), isActive: active?.document === d, isDirty: d.isDirty, isPinned: false, isPreview: false, group: { isActive: true, viewColumn: 1 } }), tabList = () => [...docs.values()].filter(d => d.uri.scheme === 'file' && d._open).map(tabOf);
const R = r => ({ startLineNumber: r.start.line + 1, startColumn: r.start.character + 1, endLineNumber: r.end.line + 1, endColumn: r.end.character + 1 });
const edit = e => ({ range: R(e.range), text: e.newText ?? e.snippet?.value ?? '', snippet: !!e.snippet });
const md = a => a.filter(x => x != null).map(x => typeof x === 'string' ? { value: x } : x.language !== undefined ? { value: '```' + x.language + '\n' + x.value + '\n```' } : { value: x.value, supportThemeIcons: !!x.supportThemeIcons, isTrusted: false, supportHtml: !!x.supportHtml });
const doc1 = x => x == null ? undefined : md([x])[0];
const RKEYS = ['iconPath', 'gutterIconPath', 'contentIconPath'];
/* decoration options: icons become data: addresses here, because the page can't read the extension's files */
function style(o) { if (!o) return undefined; const r = {}; for (const [k, v] of Object.entries(o)) r[k] = RKEYS.includes(k) ? icon(v) : v && typeof v === 'object' && !(v instanceof T.ThemeColor) ? style(v) : v; return r; }
const MIME = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', html: 'text/html', wasm: 'application/wasm' };
const mime = p => MIME[/\.(\w+)$/.exec(p)?.[1]?.toLowerCase()] || 'application/octet-stream';
function dataUrl(p) {
  if (!disk.isFile(p)) return null;
  let b = disk.bytes(p);
  if (p.endsWith('.css')) b = new TextEncoder().encode(disk.text(p).replace(/url\(\s*(['"]?)(?!data:|https?:|#)([^'")]+)\1\s*\)/g, (m, q, u) => { const d = dataUrl(path.resolve(path.dirname(p), decodeURIComponent(u.split(/[?#]/)[0]))); return d ? `url("${d}")` : m; }));
  return `data:${mime(p)};base64,${Buffer.from(b).toString('base64')}`;
}
function icon(i) {
  if (!i) return undefined; if (i instanceof T.ThemeIcon) return plain(i);
  if (i.light || i.dark) i = theme.kind === 1 || theme.kind === 4 ? i.light || i.dark : i.dark || i.light;
  const u = typeof i === 'string' ? (i.includes('://') ? Uri.parse(i) : Uri.file(i)) : i;
  if (/^(https|data)$/.test(u.scheme)) return { $img: u.toString(true) }; const d = dataUrl(u.fsPath); return d ? { $img: d } : undefined;
}

/* ---------- commands ---------- */
const cmds = new Map(), stash = new Map(); let stashN = 0;
/* keeps a command (with live argument objects) here and gives the page a number for it */
const hold = c => { if (!c) return undefined; const n = ++stashN; stash.set(n, c); if (stash.size > 6000) stash.delete(stash.keys().next().value); return { n, title: c.title || '', tooltip: c.tooltip }; };
async function runCommand(id, ...a) {
  const c = cmds.get(id); if (c) return c(...a);
  return revive(await call('cmd.exec', id, a));
}
const reg = (id, f) => { if (cmds.has(id)) throw new Error(`command '${id}' already exists`); cmds.set(id, f); tell('cmd.reg', id); return new Disposable(() => { cmds.delete(id); tell('cmd.unreg', id); }); };

/* ---------- language features: results are turned into the editor's own shapes here ---------- */
const provs = new Map(), CK = [18, 0, 1, 2, 3, 4, 5, 7, 8, 9, 12, 13, 15, 17, 27, 19, 20, 21, 23, 16, 14, 6, 10, 11, 24], items = new Map(); let itemN = 0;
const keep = (o, extra) => { const n = ++itemN; items.set(n, { o, extra }); if (items.size > 12000) { const it = items.keys(); for (let i = 0; i < 3000; i++) items.delete(it.next().value); } return n; };
const compl = (i, prov) => {
  const label = typeof i.label === 'string' ? i.label : i.label.label, ins = i.textEdit ? i.textEdit.newText : i.insertText ?? label, rg = i.textEdit?.range || i.range;
  return { label: i.label, kind: CK[i.kind ?? 9] ?? 9, detail: i.detail, documentation: doc1(i.documentation), insertText: typeof ins === 'string' ? ins : ins.value, insertTextRules: (typeof ins === 'string' ? 0 : 4) | (i.keepWhitespace ? 1 : 0), range: rg ? (rg.inserting ? { insert: R(rg.inserting), replace: R(rg.replacing) } : R(rg)) : undefined,
    sortText: i.sortText, filterText: i.filterText, preselect: i.preselect, commitCharacters: i.commitCharacters, tags: i.tags, additionalTextEdits: i.additionalTextEdits?.map(edit), cmd: hold(i.command), n: keep(i, prov) };
};
const locs = r => (r == null ? [] : Array.isArray(r) ? r : [r]).map(l => l.targetUri ? { uri: plain(l.targetUri), range: R(l.targetRange), sel: l.targetSelectionRange && R(l.targetSelectionRange), origin: l.originSelectionRange && R(l.originSelectionRange) } : { uri: plain(l.uri), range: R(l.range) });
const sym = s => s.location ? { name: s.name, detail: s.containerName || '', kind: s.kind, tags: s.tags || [], range: R(s.location.range), selectionRange: R(s.location.range) } : { name: s.name, detail: s.detail || '', kind: s.kind, tags: s.tags || [], range: R(s.range), selectionRange: R(s.selectionRange), children: (s.children || []).map(sym) };
const P = a => new Position(a[0], a[1]), RG = a => new Range(...a);
const feature = {
  async completion(p, d, t, a) { const r = await p.provideCompletionItems(d, P(a.pos), t, { triggerKind: a.kind || 0, triggerCharacter: a.ch }); if (!r) return null; const l = Array.isArray(r) ? r : r.items; return { incomplete: !!r.isIncomplete, items: l.slice(0, 3000).map(i => compl(i, p)) }; },
  async hover(p, d, t, a) { const r = await p.provideHover(d, P(a.pos), t); return r && { contents: md([].concat(r.contents)), range: r.range && R(r.range) }; },
  definition: async (p, d, t, a) => locs(await p.provideDefinition(d, P(a.pos), t)), typeDefinition: async (p, d, t, a) => locs(await p.provideTypeDefinition(d, P(a.pos), t)), implementation: async (p, d, t, a) => locs(await p.provideImplementation(d, P(a.pos), t)), declaration: async (p, d, t, a) => locs(await p.provideDeclaration(d, P(a.pos), t)),
  references: async (p, d, t, a) => locs(await p.provideReferences(d, P(a.pos), { includeDeclaration: a.decl }, t)),
  highlight: async (p, d, t, a) => (await p.provideDocumentHighlights(d, P(a.pos), t) || []).map(h => ({ range: R(h.range), kind: h.kind || 0 })),
  symbols: async (p, d, t) => (await p.provideDocumentSymbols(d, t) || []).map(sym),
  format: async (p, d, t, a) => (await p.provideDocumentFormattingEdits(d, a.opt, t) || []).map(edit), formatRange: async (p, d, t, a) => (await p.provideDocumentRangeFormattingEdits(d, RG(a.range), a.opt, t) || []).map(edit), formatType: async (p, d, t, a) => (await p.provideOnTypeFormattingEdits(d, P(a.pos), a.ch, a.opt, t) || []).map(edit),
  async codeAction(p, d, t, a) { const ds = a.diags.map(m => (diagsFor(d.uri).find(x => x.message === m.message && x.range.start.line === m.line)) || Object.assign(new T.Diagnostic(RG(m.range), m.message, m.severity), { source: m.source, code: m.code })); const r = await p.provideCodeActions(d, RG(a.range), { diagnostics: ds, only: a.only ? new T.CodeActionKind(a.only) : undefined, triggerKind: a.trigger || 1 }, t); return (r || []).map(x => ({ title: x.title, kind: x.kind?.value, preferred: x.isPreferred, disabled: x.disabled?.reason, n: keep(x, p) })); },
  codeLens: async (p, d, t) => (await p.provideCodeLenses(d, t) || []).map(l => ({ range: R(l.range), cmd: hold(l.command), n: keep(l, p) })),
  links: async (p, d, t) => (await p.provideDocumentLinks(d, t) || []).map(l => ({ range: R(l.range), url: l.target && plain(l.target), tooltip: l.tooltip })),
  color: async (p, d, t) => (await p.provideDocumentColors(d, t) || []).map(c => ({ range: R(c.range), color: { ...c.color } })), colorPres: async (p, d, t, a) => (await p.provideColorPresentations(new T.Color(a.c.red, a.c.green, a.c.blue, a.c.alpha), { document: d, range: RG(a.range) }, t) || []).map(c => ({ label: c.label, textEdit: c.textEdit && edit(c.textEdit) })),
  folding: async (p, d, t) => (await p.provideFoldingRanges(d, {}, t) || []).map(f => ({ start: f.start + 1, end: f.end + 1, kind: ['', 'comment', 'imports', 'region'][f.kind || 0] })),
  async signature(p, d, t, a) { const r = await p.provideSignatureHelp(d, P(a.pos), t, { triggerKind: a.kind || 1, triggerCharacter: a.ch, isRetrigger: !!a.re }); return r && { activeSignature: r.activeSignature || 0, activeParameter: r.activeParameter || 0, signatures: r.signatures.map(s => ({ label: s.label, documentation: doc1(s.documentation), activeParameter: s.activeParameter, parameters: (s.parameters || []).map(q => ({ label: q.label, documentation: doc1(q.documentation) })) })) }; },
  async rename(p, d, t, a) { const e = await p.provideRenameEdits(d, P(a.pos), a.name, t); return e ? applyEdit(e) : false; }, async renamePrep(p, d, t, a) { const r = await p.prepareRename(d, P(a.pos), t); const x = r && (r.range || r); return r && { range: R(x), text: r.placeholder || d.getText(x) }; },
  inlay: async (p, d, t, a) => (await p.provideInlayHints(d, RG(a.range), t) || []).map(h => ({ position: { lineNumber: h.position.line + 1, column: h.position.character + 1 }, label: typeof h.label === 'string' ? h.label : h.label.map(x => ({ label: x.value })), kind: h.kind, paddingLeft: h.paddingLeft, paddingRight: h.paddingRight, tooltip: doc1(h.tooltip) })),
  async inline(p, d, t, a) { const r = await p.provideInlineCompletionItems(d, P(a.pos), { triggerKind: a.kind || 0, selectedCompletionInfo: undefined }, t); return (Array.isArray(r) ? r : r?.items || []).map(i => ({ insertText: typeof i.insertText === 'string' ? i.insertText : { snippet: i.insertText.value }, range: i.range && R(i.range), filterText: i.filterText })); },
  async linked(p, d, t, a) { const r = await p.provideLinkedEditingRanges(d, P(a.pos), t); return r && { ranges: r.ranges.map(R) }; }, async selection(p, d, t, a) { const r = await p.provideSelectionRanges(d, a.all.map(P), t); return (r || []).map(s => { const o = []; for (; s; s = s.parent) o.push({ range: R(s.range) }); return o; }); },
  async tokens(p, d, t) { const r = await p.provideDocumentSemanticTokens(d, t); return r && { data: r.data instanceof Uint32Array ? r.data : new Uint32Array(r.data) }; }
};
let provN = 0;
const provider = (kind, sel, p, meta) => { const n = ++provN; provs.set(n, { p, kind }); tell('prov.reg', n, kind, selector(sel), meta || {}); const subs = []; if (kind === 'codeLens' && p.onDidChangeCodeLenses) subs.push(p.onDidChangeCodeLenses(() => tell('prov.changed', n))); if (kind === 'inlay' && p.onDidChangeInlayHints) subs.push(p.onDidChangeInlayHints(() => tell('prov.changed', n))); return new Disposable(() => { provs.delete(n); subs.forEach(s => s.dispose()); tell('prov.unreg', n); }); };
const selector = s => [].concat(s).map(x => typeof x === 'string' ? { language: x } : { language: x.language, scheme: x.scheme, pattern: x.pattern && (typeof x.pattern === 'string' ? x.pattern : '**/' + x.pattern.pattern.replace(/^\*\*\//, '')) });
function match(sel, d) {
  let best = 0;
  for (const s of selector(sel)) {
    if (s.language && s.language !== '*' && s.language !== d.languageId) continue; if (s.scheme && s.scheme !== '*' && s.scheme !== d.uri.scheme) continue;
    if (s.pattern && !globRe(s.pattern.replace(/^\/workspace\//, '')).test(rel(d.uri)) && !globRe(s.pattern).test(d.uri.path.slice(1))) continue;
    best = Math.max(best, s.language && s.language !== '*' || s.scheme && s.scheme !== '*' || s.pattern ? 10 : 5);
  } return best;
}

/* ---------- diagnostics ---------- */
const colls = new Map(); let collN = 0;
const diagsFor = u => [...colls.values()].flatMap(c => c.get(String(u)) || []);
function diagCollection(name) {
  const id = ++collN, m = new Map(); colls.set(id, m);
  const push = u => { const l = m.get(String(u)) || []; tell('diag', id, u, l.map(d => ({ ...R(d.range), message: d.message, severity: [8, 4, 2, 1][d.severity] ?? 8, source: d.source || name || undefined, code: d.code == null ? undefined : typeof d.code === 'object' ? String(d.code.value) : String(d.code), tags: d.tags }))); fire('diag', { uris: [Uri.parse(String(u))] }); };
  const c = { name: name || '', set(u, d) { if (Array.isArray(u)) { const g = new Map(); for (const [a, b] of u) { const k = String(a); g.set(k, b ? (g.get(k) || []).concat(b) : []); } for (const [k, v] of g) { m.set(k, v); push(k); } return; } m.set(String(u), d || []); push(u); }, delete(u) { m.set(String(u), []); push(u); m.delete(String(u)); }, clear() { for (const u of [...m.keys()]) c.delete(u); }, get: u => m.get(String(u)), has: u => m.has(String(u)), forEach(f) { m.forEach((v, k) => f(Uri.parse(k), v, c)); }, get size() { return m.size; }, dispose() { c.clear(); colls.delete(id); }, [Symbol.iterator]: () => [...m].map(([k, v]) => [Uri.parse(k), v])[Symbol.iterator]() };
  return c;
}

/* ---------- workspace ---------- */
let folder = null, conf = { user: {}, defs: {} }, theme = { kind: 2 };
const rel = u => { const p = typeof u === 'string' ? u : u.path; return p.startsWith('/workspace/') ? p.slice(11) : p; };
const files = (inc, exc, max) => {
  const pat = g => g && (typeof g === 'string' ? { re: globRe(g), base: '' } : { re: globRe(g.pattern), base: rel(g.baseUri.path === '/workspace' ? '' : g.baseUri.path) });
  const i = pat(inc), e = exc === null ? null : pat(exc) , out = []; const under = (b, p) => !b ? p : p.startsWith(b + '/') ? p.slice(b.length + 1) : null;
  for (const p of disk.f.keys()) { if (!p.startsWith('/workspace/')) continue; const r = p.slice(11), a = under(i?.base, r); if (a == null || i && !i.re.test(a)) continue; if (e) { const b = under(e.base, r); if (b != null && e.re.test(b)) continue; } out.push(Uri.file(p)); if (max && out.length >= max) break; } return out;
};
function getConfiguration(section, scope) {
  const pre = section ? section + '.' : '', all = { ...conf.defs, ...conf.user }, lang = scope?.languageId || (scope?.uri && docs.get(String(scope.uri))?.languageId) || docs.get(String(scope))?.languageId;
  if (lang) Object.assign(all, conf.defs[`[${lang}]`], conf.user[`[${lang}]`]);
  const get = (k, src = all) => { if (k in src) { const v = src[k]; return v && typeof v === 'object' && !Array.isArray(v) ? { ...v } : v; } const o = {}; let hit = false; for (const x of Object.keys(src)) if (x.startsWith(k + '.')) { hit = true; const seg = x.slice(k.length + 1).split('.'); let t = o; seg.slice(0, -1).forEach(s => { t = t[s] = t[s] && typeof t[s] === 'object' ? t[s] : {}; }); t[seg.at(-1)] = src[x]; } if (hit) return o; const i = k.lastIndexOf('.'); if (i > 0) { const par = src[k.slice(0, i)]; if (par && typeof par === 'object') return par[k.slice(i + 1)]; } };
  const c = { get: (k, d) => { const v = get(pre + k); return v === undefined ? d : v; }, has: k => get(pre + k) !== undefined, inspect: k => ({ key: pre + k, defaultValue: get(pre + k, conf.defs), globalValue: get(pre + k, conf.user) }), async update(k, v) { if (v === undefined) delete conf.user[pre + k]; else conf.user[pre + k] = v; await call('conf.set', pre + k, v === undefined ? null : v, v === undefined); } };
  const own = section ? get(section) : get(''); if (own && typeof own === 'object') for (const [k, v] of Object.entries(own)) if (!(k in c)) c[k] = v;
  return c;
}
async function applyEdit(e) { return call('edit.apply', e.ops.map(o => o.t === 'edit' ? { t: 'edit', uri: o.uri, e: edit(o.e) } : { t: o.t, uri: o.uri, to: o.to, o: { overwrite: !!o.o?.overwrite, text: o.o?.contents && new TextDecoder().decode(o.o.contents) } })); }
const contentProviders = new Map(), fsProviders = new Map(); let untitledN = 0;
async function openDoc(u) {
  if (typeof u === 'string') u = Uri.file(u);
  if (!u || !u.scheme) { const d = { uri: `untitled:Untitled-${++untitledN}`, lang: u?.language || 'plaintext', text: u?.content || '' }; const t = new TextDocument(d); docs.set(d.uri, t); fire('open', t); return t; }
  const k = String(u); if (docs.has(k)) return docs.get(k);
  let text = '', lang = 'plaintext';
  if (u.scheme === 'file') { if (!disk.isFile(u.path)) { const r = await call('file.fetch', u); if (r == null) throw new Error(`cannot open ${k}. Detail: file not found`); disk.put(u.path, r); } text = disk.text(u.path); }
  else if (contentProviders.has(u.scheme)) text = await contentProviders.get(u.scheme).provideTextDocumentContent(u, T.None) || '';
  else if (fsProviders.has(u.scheme)) text = new TextDecoder().decode(await fsProviders.get(u.scheme).readFile(u));
  else if (u.scheme !== 'untitled') throw new Error(`cannot open ${k}`);
  lang = await call('lang.of', u); const d = new TextDocument({ uri: k, lang, text }); docs.set(k, d); fire('open', d); return d;
}
const wfs = {
  async stat(u) { const f = fsProviders.get(u.scheme); if (f) return f.stat(u); try { const s = node.fs.statSync(u.fsPath); return { type: s.isDirectory() ? 2 : 1, ctime: s.ctimeMs, mtime: s.mtimeMs, size: s.size }; } catch { throw T.FileSystemError.FileNotFound(u); } },
  async readDirectory(u) { const f = fsProviders.get(u.scheme); if (f) return f.readDirectory(u); try { return node.fs.readdirSync(u.fsPath, { withFileTypes: true }).map(d => [d.name, d.isDirectory() ? 2 : 1]); } catch { throw T.FileSystemError.FileNotFound(u); } },
  async readFile(u) { const f = fsProviders.get(u.scheme); if (f) return f.readFile(u); try { return new Uint8Array(node.fs.readFileSync(u.fsPath)); } catch { const r = u.scheme === 'file' && await call('file.fetch', u); if (r != null && r !== false) { disk.put(u.path, r); return disk.bytes(u.path); } throw T.FileSystemError.FileNotFound(u); } },
  async writeFile(u, d) { const f = fsProviders.get(u.scheme); if (f) return f.writeFile(u, d, { create: true, overwrite: true }); node.fs.mkdirSync(path.dirname(u.fsPath), { recursive: true }); node.fs.writeFileSync(u.fsPath, d); await call('sync'); },
  async createDirectory(u) { node.fs.mkdirSync(u.fsPath, { recursive: true }); }, async delete(u) { try { node.fs.rmSync(u.fsPath); } catch { throw T.FileSystemError.FileNotFound(u); } await call('sync'); },
  async rename(a, b) { node.fs.renameSync(a.fsPath, b.fsPath); await call('sync'); }, async copy(a, b) { node.fs.copyFileSync(a.fsPath, b.fsPath); await call('sync'); }, isWritableFileSystem: s => s === 'file' || fsProviders.has(s) || undefined
};
const enc = new TextEncoder();
/* files changed by the extension itself: tell the page; text files travel as text */
function diskWrite(op, p, d) {
  for (const c of children) c.postMessage(op === 'write' ? { t: 'fs', op: 'put', p, d } : { t: 'fs', op: 'drop', p });
  if (!p.startsWith('/workspace/') && !(op === 'rename' && d.startsWith('/workspace/'))) return;
  let data = d; if (op === 'write' && typeof d !== 'string') try { const t = new TextDecoder('utf-8', { fatal: true }).decode(d); if (!t.includes('\0')) data = t; } catch {}
  tell('file.' + op, p, data);
}

/* ---------- windows, views, webviews ---------- */
const handles = new Map(); let hN = 0;
const handle = o => { const n = ++hN; handles.set(n, o); return n; };
function statusItem(id, al, pr) {
  if (typeof id !== 'string') { pr = al; al = id; id = undefined; }
  const n = handle({}), s = { id: id || extId + '.' + n, alignment: al || 1, priority: pr, text: '', tooltip: undefined, command: undefined, color: undefined, backgroundColor: undefined, name: undefined }; let shown = false, q = false;
  const flush = () => { if (q) return; q = true; queueMicrotask(() => { q = false; if (shown) tell('sb.set', n, { ...s, tooltip: s.tooltip && (s.tooltip.value ?? s.tooltip), cmd: s.command && hold(typeof s.command === 'string' ? { command: s.command } : s.command), command: undefined }); }); };
  return new Proxy(s, { set(o, k, v) { o[k] = v; flush(); return true; }, get: (o, k) => k === 'show' ? () => { shown = true; flush(); } : k === 'hide' ? () => { shown = false; tell('sb.hide', n); } : k === 'dispose' ? () => { shown = false; tell('sb.hide', n); } : o[k] });
}
const message = kind => (msg, ...a) => { let opt = {}; if (a[0] && typeof a[0] === 'object' && !a[0].title) opt = a.shift(); a = a.flat().filter(x => x != null); return call('msg', kind, String(msg), a.map(x => typeof x === 'string' ? x : x.title), { modal: !!opt.modal, detail: opt.detail }).then(i => i == null ? undefined : a[i]); };
const qitem = (x, i) => typeof x === 'string' ? { label: x, i } : { label: x.label, description: x.description, detail: x.detail, picked: x.picked, sep: x.kind === -1, i, icon: icon(x.iconPath), always: x.alwaysShow, btns: (x.buttons || []).map(b => ({ icon: icon(b.iconPath), tip: b.tooltip })) };
function quick(kind) {
  const E = {}, on = n => (E[n] ||= new EventEmitter()).event; const n = handle(null);
  const s = { title: undefined, step: undefined, totalSteps: undefined, enabled: true, busy: false, ignoreFocusOut: false, value: '', placeholder: undefined, items: [], activeItems: [], selectedItems: [], canSelectMany: false, matchOnDescription: false, matchOnDetail: false, keepScrollPosition: false, sortByLabel: true, buttons: [], password: false, prompt: undefined, validationMessage: undefined };
  let shown = false, q = false; const send = () => { q = false; if (shown) tell('q.set', n, kind, { ...s, items: s.items.map(qitem), activeItems: undefined, selectedItems: s.selectedItems.map(x => s.items.indexOf(x)), buttons: s.buttons.map(b => ({ icon: icon(b.iconPath), tip: b.tooltip })), validationMessage: s.validationMessage && (s.validationMessage.message ?? s.validationMessage) }); };
  const m = { onDidChangeValue: on('value'), onDidAccept: on('accept'), onDidHide: on('hide'), onDidChangeActive: on('active'), onDidChangeSelection: on('sel'), onDidTriggerButton: on('btn'), onDidTriggerItemButton: on('ibtn'), show() { shown = true; send(); }, hide() { if (shown) { shown = false; tell('q.hide', n); E.hide?.fire({ reason: 3 }); } }, dispose() { m.hide(); handles.delete(n); } };
  handles.set(n, { on(e, v) { if (e === 'value') { s.value = v; E.value?.fire(v); } else if (e === 'active') { s.activeItems = v.map(i => s.items[i]).filter(Boolean); E.active?.fire(s.activeItems); } else if (e === 'accept') { if (kind === 'pick') { s.selectedItems = v.map(i => s.items[i]).filter(Boolean); E.sel?.fire(s.selectedItems); } E.accept?.fire({ inBackground: false }); } else if (e === 'hide') { if (shown) { shown = false; E.hide?.fire({ reason: 2 }); } } else if (e === 'btn') E.btn?.fire(s.buttons[v]); else if (e === 'ibtn') { const it = s.items[v[0]]; E.ibtn?.fire({ item: it, button: it.buttons[v[1]] }); } } });
  return new Proxy(s, { get: (o, k) => k in m ? m[k] : o[k], set(o, k, v) { o[k] = v; if (shown && !q && k !== 'activeItems') { q = true; queueMicrotask(send); } return true; }, has: (o, k) => k in o || k in m });
}
/* Extension files used by a page (webview) are put into it as data: addresses */
const RES = 'https://barn-ext.invalid';
const fill = h => String(h).replace(/https:\/\/barn-ext\.invalid(\/[^"'\s)<>\\]*)/g, (m, p) => dataUrl(decodeURIComponent(p.split(/[?#]/)[0])) || m);
function webview(n, opts) {
  const em = new EventEmitter(); let html = '', o = opts || {};
  return { em, api: { get html() { return html; }, set html(v) { html = v; tell('wv.html', n, fill(v), { scripts: !!o.enableScripts }); }, get options() { return o; }, set options(v) { o = v; }, cspSource: 'data: blob: ' + RES, asWebviewUri: u => u.scheme === 'file' ? Uri.parse(RES + u.path.split('/').map(encodeURIComponent).join('/')) : u, onDidReceiveMessage: em.event, postMessage: async m => { tell('wv.post', n, m); return true; } } };
}
const viewProviders = new Map(), panelSer = new Map(), trees = new Map();
function createPanel(type, title, show, opts) {
  const n = handle(null), w = webview(n, opts), dis = new EventEmitter(), st = new EventEmitter(); let dead = false, ti = title;
  const p = { viewType: type, webview: w.api, options: opts || {}, active: true, visible: true, viewColumn: 1, iconPath: undefined, onDidDispose: dis.event, onDidChangeViewState: st.event, get title() { return ti; }, set title(v) { ti = v; tell('panel.title', n, v); }, reveal() { tell('panel.show', n); }, dispose() { if (dead) return; dead = true; tell('panel.close', n); dis.fire(); } };
  handles.set(n, { on(e, v) { if (e === 'msg') w.em.fire(v); else if (e === 'closed') { if (!dead) { dead = true; dis.fire(); } } else if (e === 'state') { p.active = p.visible = v; st.fire({ webviewPanel: p }); } } });
  tell('panel.open', n, title, { scripts: !!opts?.enableScripts }); return p;
}
function treeView(id, o) {
  const p = o.treeDataProvider, t = { p, items: new Map(), ids: new Map(), n: 0, o }; trees.set(id, t); const E = {}, on = k => (E[k] ||= new EventEmitter()).event; let sel = [];
  t.on = (e, v) => { if (e === 'sel') { sel = v.map(h => t.items.get(h)); E.sel?.fire({ selection: sel }); } else if (e === 'exp') E.exp?.fire({ element: t.items.get(v) }); else if (e === 'col') E.col?.fire({ element: t.items.get(v) }); else if (e === 'vis') { V.visible = v; E.vis?.fire({ visible: v }); } };
  const sub = p.onDidChangeTreeData?.(() => { tell('tree.refresh', id); }); let V;
  const base = { visible: false, onDidChangeSelection: on('sel'), onDidExpandElement: on('exp'), onDidCollapseElement: on('col'), onDidChangeVisibility: on('vis'), onDidChangeCheckboxState: on('chk'), onDidChangeActiveItem: on('act'), get selection() { return sel; }, async reveal() { tell('view.show', id); }, dispose() { sub?.dispose(); trees.delete(id); tell('tree.unreg', id); }, title: undefined, message: undefined, description: undefined, badge: undefined };
  tell('tree.reg', id); V = new Proxy(base, { set(b, k, v) { b[k] = v; if (['title', 'message', 'description', 'badge'].includes(k)) tell('tree.meta', id, { [k]: v }); return true; } }); return V;
}
async function treeKids(id, h) {
  const t = trees.get(id); if (!t) return []; if (h == null) { t.items.clear(); }
  const kids = await t.p.getChildren(h == null ? undefined : t.items.get(h)) || [], out = [];
  for (const k of kids) { let i = await t.p.getTreeItem(k); const n = ++t.n; t.items.set(n, k); const lb = i.label && typeof i.label === 'object' ? i.label.label : i.label; out.push({ h: n, label: lb ?? (i.resourceUri ? path.basename(i.resourceUri.path) : ''), desc: i.description === true ? (i.resourceUri ? rel(i.resourceUri) : '') : i.description, tip: i.tooltip?.value ?? (typeof i.tooltip === 'string' ? i.tooltip : undefined), state: i.collapsibleState || 0, icon: icon(i.iconPath), file: i.resourceUri && !i.iconPath ? i.resourceUri.path : undefined, ctx: i.contextValue, cmd: hold(i.command) }); }
  return out;
}
let progN = 0;
function output(name, o) {
  const lg = o && (o.log || (typeof o === 'object' && o.log)); const w = s => tell('out', name, s); const stamp = l => (...a) => w(`${new Date().toISOString().slice(11, 19)} [${l}] ${a.map(x => x instanceof Error ? x.stack : typeof x === 'object' ? JSON.stringify(x) : x).join(' ')}\n`);
  return { name, append: s => w(String(s)), appendLine: s => w(s + '\n'), replace(s) { tell('out.clear', name); w(s); }, clear() { tell('out.clear', name); }, show() { tell('out.show', name); }, hide() {}, dispose() {}, logLevel: 3, onDidChangeLogLevel: event('loglevel'), trace: lg ? () => {} : undefined, debug: lg ? () => {} : undefined, info: stamp('info'), warn: stamp('warning'), error: stamp('error') };
}
const colorTheme = () => ({ kind: theme.kind });
const dis = () => new Disposable(() => {});
const soft = n => new Proxy({}, { get: (o, k) => k in o ? o[k] : typeof k === 'string' && /^onDid|^onWill/.test(k) ? event(n + k) : typeof k === 'string' && k !== 'then' ? (...a) => /^(register|create|set)/.test(k) ? Object.assign(new Disposable(() => {}), soft2) : undefined : undefined });
const soft2 = {};

function buildApi(pkg) {
  const state = init.state;
  const self_ = { id: extId, extensionUri: Uri.file(extRoot), extensionPath: extRoot, isActive: true, packageJSON: pkg, extensionKind: 2, exports: undefined, activate: async () => self_.exports };
  const window = {
    get activeTextEditor() { return active || undefined; }, get visibleTextEditors() { return active ? [active] : []; }, visibleNotebookEditors: [], activeNotebookEditor: undefined, terminals: [], activeTerminal: undefined, state: { focused: true, active: true }, get activeColorTheme() { return colorTheme(); },
    tabGroups: { get all() { return [this.activeTabGroup]; }, get activeTabGroup() { const tabs = tabList(); return { isActive: true, viewColumn: 1, tabs, activeTab: tabs.find(t => t.isActive) }; }, onDidChangeTabs: event('tabs'), onDidChangeTabGroups: event('tabgroups'), async close() { return false; } },
    onDidChangeActiveTextEditor: event('active'), onDidChangeVisibleTextEditors: event('visible'), onDidChangeTextEditorSelection: event('selection'), onDidChangeTextEditorVisibleRanges: event('ranges'), onDidChangeTextEditorOptions: event('edopt'), onDidChangeTextEditorViewColumn: event('col'), onDidChangeWindowState: event('focus'), onDidChangeActiveColorTheme: event('theme'), onDidOpenTerminal: event('to'), onDidCloseTerminal: event('tc'), onDidChangeActiveTerminal: event('ta'), onDidChangeTerminalState: event('ts'), onDidChangeTerminalShellIntegration: event('tsi'), onDidStartTerminalShellExecution: event('tse'), onDidEndTerminalShellExecution: event('tee'), onDidChangeActiveNotebookEditor: event('nb'), onDidChangeVisibleNotebookEditors: event('nbv'), onDidChangeNotebookEditorSelection: event('nbs'), onDidChangeNotebookEditorVisibleRanges: event('nbr'),
    showInformationMessage: message('info'), showWarningMessage: message('warn'), showErrorMessage: message('error'),
    async showQuickPick(list, o = {}, tok) { list = await list; if (!list) return; const n = handle(null); const r = await call('q.pick', list.map(qitem), { title: o.title, placeholder: o.placeHolder, many: !!o.canPickMany, desc: !!o.matchOnDescription, detail: !!o.matchOnDetail }); handles.delete(n); return r == null ? undefined : o.canPickMany ? r.map(i => list[i]) : list[r[0]]; },
    async showInputBox(o = {}) { const n = handle({ on: async (e, v) => { const r = o.validateInput && await o.validateInput(v); return r ? (r.message ?? r) : null; } }); const r = await call('q.input', n, { title: o.title, prompt: o.prompt, placeholder: o.placeHolder, value: o.value || '', password: !!o.password, check: !!o.validateInput, sel: o.valueSelection }); handles.delete(n); return r == null ? undefined : r; },
    createQuickPick: () => quick('pick'), createInputBox: () => quick('input'), showWorkspaceFolderPick: async () => folder,
    async showOpenDialog(o = {}) { const all = files('**/*'); const r = await call('q.pick', all.map((u, i) => ({ label: path.basename(u.path), description: path.dirname(rel(u)), i })), { title: o.title || o.openLabel || 'Open', many: !!o.canSelectMany, desc: true }); return r ? r.map(i => all[i]) : undefined; },
    async showSaveDialog(o = {}) { const v = await window.showInputBox({ title: o.title || 'Save As', value: o.defaultUri ? rel(o.defaultUri) : '', prompt: 'File name in this project' }); return v ? Uri.file('/workspace/' + v.replace(/^\/+/, '')) : undefined; },
    createStatusBarItem: statusItem, setStatusBarMessage(t, x) { const id = ++progN; tell('sb.msg', id, String(t)); const d = new Disposable(() => tell('sb.msg', id, '')); if (typeof x === 'number') setTimeout(() => d.dispose(), x); else x?.then?.(() => d.dispose(), () => d.dispose()); return d; }, createOutputChannel: output,
    async withProgress(o, f) { const n = ++progN, c = new T.CancellationTokenSource(); const h = handle({ on: () => c.cancel() }); tell('prog', n, { title: o.title || '', where: typeof o.location === 'number' ? o.location : 10, h, cancel: !!o.cancellable }); try { return await f({ report: v => tell('prog', n, { message: v.message, inc: v.increment }) }, c.token); } finally { tell('prog', n, null); handles.delete(h); } }, withScmProgress: f => window.withProgress({ location: 10 }, f),
    async showTextDocument(d, o) { if (d instanceof Uri || d.scheme) d = await openDoc(d); if (typeof o === 'number') o = {}; await call('ed.show', d.uri, d.uri.scheme === 'file' ? null : { text: d.getText(), lang: d.languageId }, o?.selection ? R(o.selection) : null, !!o?.preserveFocus); if (d.uri.scheme !== 'file' && active?.document !== d) { active = new TextEditor(d, { sel: [[0, 0, 0, 0]], opt: { tabSize: 2, insertSpaces: true } }); fire('active', active); } return active && String(active.document.uri) === String(d.uri) ? active : new TextEditor(d, { sel: [[0, 0, 0, 0]], opt: { tabSize: 2, insertSpaces: true } }); },
    createTextEditorDecorationType(o) { const key = extId + '-' + handle({}); tell('deco.type', key, { ...style(o), light: undefined, dark: undefined, ...style(theme.kind === 1 || theme.kind === 4 ? o.light : o.dark) }); return { key, dispose() { tell('deco.drop', key); } }; },
    createWebviewPanel: createPanel, registerWebviewPanelSerializer: (t, s) => { panelSer.set(t, s); return dis(); }, registerWebviewViewProvider(id, p) { viewProviders.set(id, p); tell('wview.reg', id); return new Disposable(() => viewProviders.delete(id)); }, registerCustomEditorProvider: dis, registerUriHandler: dis, registerFileDecorationProvider: dis, registerTerminalLinkProvider: dis, registerTerminalProfileProvider: dis,
    createTreeView: treeView, registerTreeDataProvider: (id, p) => treeView(id, { treeDataProvider: p }),
    createTerminal(a) { const o = typeof a === 'string' ? { name: a } : a || {}, name = o.name || 'Terminal'; if (o.pty) { o.pty.onDidWrite?.(s => tell('term', name, s)); setTimeout(() => o.pty.open?.({ columns: 80, rows: 24 }), 0); } const t = { name, processId: Promise.resolve(1), creationOptions: o, exitStatus: undefined, state: { isInteractedWith: false }, sendText(s) { if (o.pty) return o.pty.handleInput?.(s + '\r'); tell('term.run', name, String(s)); }, show() { tell('term.show'); }, hide() {}, dispose() { o.pty?.close?.(); fire('tc', t); } }; window.terminals.push(t); fire('to', t); return t; }
  };
  const evFile = (n) => event('f.' + n);
  const workspace = {
    get workspaceFolders() { return folder ? [folder] : undefined; }, get name() { return folder?.name; }, get rootPath() { return folder?.uri.fsPath; }, workspaceFile: undefined, isTrusted: true, get textDocuments() { return [...docs.values()].filter(d => d._open || d.uri.scheme !== 'file'); }, notebookDocuments: [], fs: wfs,
    getWorkspaceFolder: u => u && u.scheme === 'file' && (u.path + '/').startsWith('/workspace/') ? folder : undefined, asRelativePath: (u, inc) => { const p = typeof u === 'string' ? u : u.path; return p.startsWith('/workspace/') ? (inc ? folder.name + '/' : '') + p.slice(11) : p; }, updateWorkspaceFolders: () => false,
    getConfiguration, findFiles: async (i, e, m) => files(i, e, m), openTextDocument: openDoc, applyEdit, async saveAll() { return call('doc.saveAll'); }, save: async u => { await call('doc.save', u); return u; },
    createFileSystemWatcher(g, a, b, c) { const re = typeof g === 'string' ? globRe(g.replace(/^\/workspace\//, '')) : globRe(g.pattern), base = typeof g === 'string' || g.baseUri.path === '/workspace' ? '' : rel(g.baseUri) + '/'; const E = { create: new EventEmitter(), change: new EventEmitter(), delete: new EventEmitter() }; const s = event('watch')(({ k, p }) => { const r = rel(p); if (r.startsWith(base) && re.test(r.slice(base.length))) E[k].fire(Uri.file(p)); }); return { ignoreCreateEvents: !!a, ignoreChangeEvents: !!b, ignoreDeleteEvents: !!c, onDidCreate: E.create.event, onDidChange: E.change.event, onDidDelete: E.delete.event, dispose: () => s.dispose() }; },
    registerTextDocumentContentProvider(s, p) { contentProviders.set(s, p); const d = p.onDidChange?.(async u => { const x = docs.get(String(u)); if (!x) return; const t = await p.provideTextDocumentContent(u, T.None); setText(x, t || ''); x.version++; tell('virt.text', u, t || ''); fire('change', { document: x, contentChanges: [], reason: undefined }); }); return new Disposable(() => { contentProviders.delete(s); d?.dispose(); }); },
    registerFileSystemProvider(s, p) { fsProviders.set(s, p); return new Disposable(() => fsProviders.delete(s)); }, registerNotebookSerializer: dis, registerTaskProvider: dis, requestWorkspaceTrust: async () => true,
    onDidOpenTextDocument: event('open'), onDidCloseTextDocument: event('close'), onDidChangeTextDocument: event('change'), onDidSaveTextDocument: event('save'), onWillSaveTextDocument: event('willsave'), onDidChangeConfiguration: event('conf'), onDidChangeWorkspaceFolders: event('folders'), onDidCreateFiles: evFile('create'), onDidDeleteFiles: evFile('delete'), onDidRenameFiles: evFile('rename'), onWillCreateFiles: event('wc'), onWillDeleteFiles: event('wd'), onWillRenameFiles: event('wr'), onDidGrantWorkspaceTrust: event('trust'), onDidOpenNotebookDocument: event('no'), onDidCloseNotebookDocument: event('nc'), onDidSaveNotebookDocument: event('ns'), onDidChangeNotebookDocument: event('nch'), onWillSaveNotebookDocument: event('nw')
  };
  const L = (k, meta) => (s, p, ...a) => provider(k, s, p, meta ? meta(a) : {});
  const languages = {
    getLanguages: () => call('lang.all'), async setTextDocumentLanguage(d, l) { d.languageId = l; tell('lang.set', d.uri, l); return d; }, match, createDiagnosticCollection: diagCollection, getDiagnostics: u => u ? diagsFor(u) : [...new Set([...colls.values()].flatMap(c => [...c.keys()]))].map(k => [Uri.parse(k), diagsFor(k)]), onDidChangeDiagnostics: event('diag'),
    setLanguageConfiguration(l, c) { tell('lang.conf', l, c); return dis(); }, createLanguageStatusItem: () => ({ dispose() {} }),
    registerCompletionItemProvider: (s, p, ...t) => provider('completion', s, p, { triggers: t.flat(), resolve: !!p.resolveCompletionItem }), registerInlineCompletionItemProvider: L('inline'), registerHoverProvider: L('hover'), registerDefinitionProvider: L('definition'), registerDeclarationProvider: L('declaration'), registerTypeDefinitionProvider: L('typeDefinition'), registerImplementationProvider: L('implementation'), registerReferenceProvider: L('references'), registerDocumentHighlightProvider: L('highlight'), registerDocumentSymbolProvider: L('symbols'),
    registerDocumentFormattingEditProvider: L('format'), registerDocumentRangeFormattingEditProvider: L('formatRange'), registerOnTypeFormattingEditProvider: L('formatType', a => ({ triggers: a })), registerCodeActionsProvider: L('codeAction', a => ({ kinds: a[0]?.providedCodeActionKinds?.map(k => k.value) })), registerCodeLensProvider: (s, p) => provider('codeLens', s, p, { resolve: !!p.resolveCodeLens }), registerDocumentLinkProvider: L('links'), registerColorProvider: L('color'), registerFoldingRangeProvider: L('folding'), registerSelectionRangeProvider: L('selection'), registerLinkedEditingRangeProvider: L('linked'),
    registerSignatureHelpProvider: (s, p, ...t) => provider('signature', s, p, t[0] && typeof t[0] === 'object' ? { triggers: t[0].triggerCharacters, re: t[0].retriggerCharacters } : { triggers: t }), registerRenameProvider: (s, p) => provider('rename', s, p, { prep: !!p.prepareRename }), registerInlayHintsProvider: L('inlay'), registerDocumentSemanticTokensProvider: L('tokens', a => ({ legend: { tokenTypes: a[0].tokenTypes, tokenModifiers: a[0].tokenModifiers } })),
    registerDocumentRangeSemanticTokensProvider: dis, registerWorkspaceSymbolProvider: dis, registerCallHierarchyProvider: dis, registerTypeHierarchyProvider: dis, registerEvaluatableExpressionProvider: dis, registerInlineValuesProvider: dis, registerDocumentDropEditProvider: dis, registerDocumentPasteEditProvider: dis
  };
  const commands = { registerCommand: (id, f, th) => reg(id, th ? f.bind(th) : f), registerTextEditorCommand: (id, f, th) => reg(id, (...a) => { if (!active) return; const es = []; const b = { replace: (r, t) => es.push(T.TextEdit.replace(Position.isPosition(r) ? new Range(r, r) : r, t)), insert: (p, t) => es.push(T.TextEdit.insert(p, t)), delete: r => es.push(T.TextEdit.delete(r)), setEndOfLine() {} }; const ed = active; const r = f.call(th, ed, b, ...a); if (es.length) return call('ed.edit', ed.document.uri, es.map(edit)); return r; }), executeCommand: runCommand, async getCommands(x) { return [...cmds.keys(), ...(await call('cmd.list'))].filter(c => !x || c[0] !== '_'); }, registerDiffInformationCommand: dis };
  const env = { appName: 'Barn IDE', appRoot: '/app', appHost: 'desktop', uriScheme: 'vscode', language: 'en', machineId: init.machine, sessionId: init.machine + Date.now(), isNewAppInstall: false, isAppPortable: false, uiKind: 1, remoteName: undefined, shell: '/bin/sh', isTelemetryEnabled: false, logLevel: 3, onDidChangeTelemetryEnabled: event('tel'), onDidChangeLogLevel: event('ll'), onDidChangeShell: event('sh'), clipboard: { readText: () => call('clip.read'), writeText: t => call('clip.write', String(t)) }, openExternal: u => call('open', String(u.toString(true))), asExternalUri: async u => u, createTelemetryLogger: () => ({ logUsage() {}, logError() {}, dispose() {}, isUsageEnabled: false, isErrorsEnabled: false, onDidChangeEnableStates: event('te') }) };
  const memento = k => { const m = state[k] ||= {}; return { get: (x, d) => x in m ? m[x] : d, keys: () => Object.keys(m), async update(x, v) { if (v === undefined) delete m[x]; else m[x] = v; await call('state', k, m); }, setKeysForSync() {} }; };
  const secEv = new EventEmitter(), sec = memento('secrets');
  const env1 = { persistent: true, description: '', replace() {}, append() {}, prepend() {}, get() {}, forEach() {}, delete() {}, clear() {}, getScoped: () => env1 };
  const ctx = { subscriptions: [], workspaceState: memento('ws:' + init.project.id), globalState: memento('global'), secrets: { get: async k => sec.get(k), keys: async () => sec.keys(), store: async (k, v) => { await sec.update(k, v); secEv.fire({ key: k }); }, delete: async k => { await sec.update(k, undefined); secEv.fire({ key: k }); }, onDidChange: secEv.event }, extensionUri: Uri.file(extRoot), extensionPath: extRoot, extension: self_, extensionMode: 1, asAbsolutePath: p => path.join(extRoot, p), environmentVariableCollection: env1, languageModelAccessInformation: { onDidChange: event('lma'), canSendRequest: () => undefined } };
  for (const [k, p] of Object.entries({ storage: '/home/barn/storage/' + init.project.id, globalStorage: '/home/barn/global/' + extId, log: '/tmp/log/' + extId })) { disk.dir(p); ctx[k + 'Uri'] = Uri.file(p); ctx[k + 'Path'] = p; }
  for (const [n, t] of builtinLanguages.files) disk.put('/extensions/vscode.languages/' + n, t);
  for (const o of init.others) for (const [p, c] of o.langs || []) disk.put(path.join('/extensions/' + o.id, p), JSON.stringify(c));
  const others = new Map([...init.others, { id: 'vscode.languages', pkg: builtinLanguages.pkg }].map(o => [o.id.toLowerCase(), { id: o.id, isActive: false, packageJSON: o.pkg, extensionPath: '/extensions/' + o.id, extensionUri: Uri.file('/extensions/' + o.id), extensionKind: 2, exports: undefined, activate: async () => { await call('ext.activate', o.id); return undefined; } }]));
  const extensions = { getExtension: id => id.toLowerCase() === extId.toLowerCase() ? self_ : others.get(id.toLowerCase()), get all() { return [self_, ...others.values()]; }, onDidChange: event('exts') };
  const l10n = { t: (s, ...a) => { if (typeof s === 'object') { a = [].concat(s.args || []); s = s.message; } const m = a.length === 1 && a[0] && typeof a[0] === 'object' ? a[0] : a; return s.replace(/\{(\w+)\}/g, (x, k) => m[k] ?? x); }, bundle: undefined, uri: undefined };
  const nothing = (n, x) => Object.assign(Object.create(soft(n)), x);
  const testItems = () => { const m = new Map(); return { add: i => m.set(i.id, i), delete: i => m.delete(i), get: i => m.get(i), replace(a) { m.clear(); a.forEach(i => m.set(i.id, i)); }, forEach: f => m.forEach(f), get size() { return m.size; }, [Symbol.iterator]: () => m[Symbol.iterator]() }; };
  const rest = {
    debug: nothing('debug', { breakpoints: [], activeDebugSession: undefined, activeDebugConsole: { append() {}, appendLine() {} }, startDebugging: async () => { window.showWarningMessage('Debuggers can\'t run on this device yet.'); return false; }, registerDebugConfigurationProvider: dis, registerDebugAdapterDescriptorFactory: dis, registerDebugAdapterTrackerFactory: dis }), tasks: nothing('tasks', { taskExecutions: [], fetchTasks: async () => [], executeTask: async t => { const c = t.execution?.commandLine || t.execution?.process; if (c) tell('term.run', t.name, [c, ...(t.execution.args || [])].join(' ')); return { task: t, terminate() {} }; } }),
    scm: nothing('scm', { inputBox: { value: '' }, createSourceControl: (id, label) => ({ id, label, inputBox: { value: '', placeholder: '' }, count: 0, createResourceGroup: (i, l) => ({ id: i, label: l, resourceStates: [], dispose() {} }), dispose() {} }) }), comments: nothing('comments', { createCommentController: (id, label) => ({ id, label, createCommentThread: () => ({ comments: [], dispose() {} }), dispose() {} }) }), tests: nothing('tests', { createTestController: (id, label) => ({ id, label, items: testItems(), createTestItem: (i, l, u) => ({ id: i, label: l, uri: u, children: testItems(), tags: [], canResolveChildren: false, busy: false }), createRunProfile: () => ({ dispose() {} }), createTestRun: () => ({ enqueued() {}, started() {}, passed() {}, failed() {}, skipped() {}, errored() {}, appendOutput() {}, end() {}, token: T.None }), invalidateTestResults() {}, dispose() {} }) }),
    authentication: nothing('auth', { getSession: async (p, s, o) => { if (o?.createIfNone || o?.forceNewSession) throw new Error('Signing in through extensions isn\'t supported in Barn IDE yet'); return undefined; }, getAccounts: async () => [] }), notebooks: nothing('notebooks', { createNotebookController: () => ({ dispose() {}, onDidChangeSelectedNotebooks: event('nbc'), updateNotebookAffinity() {} }), createRendererMessaging: () => ({ onDidReceiveMessage: event('nbm'), postMessage: async () => false }) }), chat: nothing('chat', { createChatParticipant: () => ({ dispose() {}, onDidReceiveFeedback: event('cf') }) }), lm: nothing('lm', { selectChatModels: async () => [], tools: [], onDidChangeChatModels: event('lm') })
  };
  const base = { version: '1.106.0', ...T, None: undefined, CancellationToken: undefined, window, workspace, languages, commands, env, extensions, l10n, ...rest };
  delete base.None; delete base.CancellationToken;
  /* API names newer than this list: give a plain class, so "extends vscode.Something" still loads */
  const stubs = {}; const api = Object.assign(Object.create(new Proxy({}, { get: (o, k) => typeof k === 'string' && /^[A-Z]\w+$/.test(k) ? stubs[k] ||= class { constructor(...a) { this.args = a; } } : undefined })), base);
  return { api, ctx, self_ };
}

/* ---------- start ---------- */
let init = null, mod = null, started = null;
async function start(d) {
  init = d; extId = d.id; extRoot = '/extensions/' + d.id; const pkg = d.pkg;
  const zip = await JSZip.loadAsync(d.vsix), jobs = [];
  zip.forEach((p, f) => { if (f.dir || !p.startsWith('extension/') || /\.(map|exe|dll|dylib|so|gif|mp4|mov|vsix)$/i.test(p)) return; const q = extRoot + '/' + path.normalize(p.slice(10)); if (!q.startsWith(extRoot + '/') || q.includes('/../')) return; jobs.push(f.async('uint8array').then(b => disk.put(q, b))); });
  await Promise.all(jobs); disk.dir(extRoot); disk.put(extRoot + '/package.json', JSON.stringify(pkg));
  disk.dir('/workspace'); for (const [p, t] of d.files) disk.put('/workspace/' + p, t);
  folder = { uri: Uri.file('/workspace'), name: d.project.name, index: 0 }; conf = d.conf; theme = d.theme;
  node = makeNode({ disk, cwd: '/', stdout: s => log('log', [s]), stderr: s => log('warn', [s]), spawnWorker, onExit: () => {} });
  disk.onWrite = diskWrite;
  for (const l of ['log', 'info', 'warn', 'error', 'debug']) { const o = console[l].bind(console); console[l] = (...a) => { o(...a); log(l, a); }; }
  self.addEventListener('unhandledrejection', e => { e.preventDefault(); if (node.process.listenerCount('unhandledRejection')) return node.process.emit('unhandledRejection', e.reason, e.promise); log('error', [e.reason || 'Unhandled promise']); });
  self.addEventListener('error', e => { e.preventDefault(); log('error', [e.error || e.message]); });
  /* web extensions start workers from their own files */
  self.Worker = function (u, o) { u = String(u); if (u.startsWith('file:') || u.startsWith(RES)) { const p = decodeURIComponent(new URL(u).pathname); u = URL.createObjectURL(new Blob([disk.bytes(p)], { type: 'text/javascript' })); } return new RealWorker(u, o); };
  const realFetch = self.fetch.bind(self); self.fetch = async (u, o) => { const s = String(u?.url || u); if (s.startsWith('file:')) { const p = decodeURIComponent(new URL(s).pathname); return disk.isFile(p) ? new Response(disk.bytes(p), { headers: { 'Content-Type': mime(p) } }) : new Response('', { status: 404 }); } return realFetch(u, o); };
  for (const x of d.docs) { const t = new TextDocument(x); t._open = true; docs.set(String(t.uri), t); }
  if (d.active && docs.has(d.active.uri)) active = new TextEditor(docs.get(d.active.uri), d.active);
  const { api, ctx, self_ } = buildApi(pkg); node.hooks.vscode = api;
  /* Prefer the web build of an extension when it has one: it is made to run in a browser */
  const entries = [pkg.browser, pkg.main].filter(x => typeof x === 'string'); let last;
  for (const e of entries) { try { mod = node.load(node.resolve('./' + e.replace(/^\.\//, ''), extRoot)); last = null; break; } catch (x) { last = x; mod = null; } }
  if (last) throw last; if (mod?.default && !mod.activate && mod.default.activate) mod = mod.default;
  started = { ctx }; if (mod && typeof mod.activate === 'function') self_.exports = await mod.activate(ctx);
}
const on = {
  start, async stop() { try { await Promise.race([mod?.deactivate?.(), new Promise(r => setTimeout(r, 1500))]); for (const s of started?.ctx.subscriptions || []) try { s?.dispose?.(); } catch {} } catch {} },
  async cmd(id, a) { const f = cmds.get(id); if (!f) throw new Error(`command '${id}' not found`); return plain(await f(...revive(a || []))); },
  async held(n) { const c = stash.get(n); if (c) await runCommand(c.command, ...(c.arguments || [])); },
  async prov(n, kind, uri, a) { const p = provs.get(n); if (!p) return null; const d = docs.get(uri) || await openDoc(Uri.parse(uri)); return feature[kind](p.p, d, new T.CancellationTokenSource().token, a); },
  async resolve(n, kind) {
    const h = items.get(n); if (!h) return null; const p = h.extra;
    if (kind === 'completion') return compl(p.resolveCompletionItem ? await p.resolveCompletionItem(h.o, T.None) || h.o : h.o, p);
    if (kind === 'lens') { const l = p.resolveCodeLens ? await p.resolveCodeLens(h.o, T.None) || h.o : h.o; return hold(l.command); }
    if (kind === 'action') { let x = h.o; if (typeof x.command === 'string') { await runCommand(x.command, ...(x.arguments || [])); return; } if (!x.edit && p.resolveCodeAction) x = await p.resolveCodeAction(x, T.None) || x; if (x.edit) await applyEdit(x.edit); if (x.command) await runCommand(x.command.command, ...(x.command.arguments || [])); }
  },
  handle: (n, e, v) => handles.get(n)?.on?.(e, v), tree: treeKids, treeEv: (id, e, v) => trees.get(id)?.on(e, v),
  async view(id) { const p = viewProviders.get(id); if (!p) return null; const n = handle(null), w = webview(n, {}), dis = new EventEmitter(), vis = new EventEmitter(); const v = { viewType: id, webview: w.api, visible: true, title: undefined, description: undefined, badge: undefined, onDidDispose: dis.event, onDidChangeVisibility: vis.event, show() { tell('view.show', id); } }; handles.set(n, { on(e, x) { if (e === 'msg') w.em.fire(x); else if (e === 'state') { v.visible = x; vis.fire(); } } }); tell('wview.id', id, n); await p.resolveWebviewView(v, { state: undefined }, T.None); return n; },
  docOpen(x) { let t = docs.get(x.uri); if (t) { t._open = true; if (t.getText() !== x.text) setText(t, x.text); } else { t = new TextDocument(x); t._open = true; docs.set(x.uri, t); fire('open', t); fire('tabs', { opened: [tabOf(t)], closed: [], changed: [] }); } },
  docClose(u) { const t = docs.get(u); if (t) { t.isClosed = true; docs.delete(u); fire('close', t); fire('tabs', { opened: [], closed: [tabOf(t)], changed: [] }); } },
  docChange(u, v, ch, eol) { const t = docs.get(u); if (!t) return; const cc = ch.map(c => ({ range: new Range(c.range.startLineNumber - 1, c.range.startColumn - 1, c.range.endLineNumber - 1, c.range.endColumn - 1), rangeOffset: c.rangeOffset, rangeLength: c.rangeLength, text: c.text })); let s = t._t; for (const c of cc) s = s.slice(0, c.rangeOffset) + c.text + s.slice(c.rangeOffset + c.rangeLength); setText(t, s); t.version = v; t.isDirty = true; if (t.uri.scheme === 'file') disk.put(t.uri.path, s); fire('change', { document: t, contentChanges: cc, reason: undefined }); },
  docSave(u) { const t = docs.get(u); if (t) { t.isDirty = false; fire('save', t); } }, docLang(u, l) { const t = docs.get(u); if (t && t.languageId !== l) { fire('close', t); t.languageId = l; fire('open', t); } },
  active(a) { const d = a && docs.get(a.uri); active = d ? new TextEditor(d, a) : null; fire('active', active || undefined); fire('visible', active ? [active] : []); fire('tabs', { opened: [], closed: [], changed: d ? [tabOf(d)] : [] }); },
  selection(u, sel, vis, k) { if (!active || String(active.document.uri) !== u) return; if (sel) { active._s = sel.map(x => new Selection(...x)); fire('selection', { textEditor: active, selections: active._s, kind: k }); } if (vis) { active.visibleRanges = [new Range(...vis)]; fire('ranges', { textEditor: active, visibleRanges: active.visibleRanges }); } },
  file(op, p, d) { const f = '/workspace/' + p, had = disk.isFile(f); for (const c of children) c.postMessage(op === 'delete' ? { t: 'fs', op: 'drop', p: f } : { t: 'fs', op: 'put', p: f, d }); if (op === 'delete') { disk.drop(f); fire('f.delete', { files: [Uri.file(f)] }); fire('watch', { k: 'delete', p: f }); } else { disk.put(f, d); if (!had) fire('f.create', { files: [Uri.file(f)] }); fire('watch', { k: had && op !== 'create' ? 'change' : 'create', p: f }); } },
  conf(c) { const old = conf; conf = c; const keys = new Set([...Object.keys(old.user), ...Object.keys(c.user)].filter(k => JSON.stringify(old.user[k]) !== JSON.stringify(c.user[k]))); if (keys.size) fire('conf', { affectsConfiguration: s => [...keys].some(k => k === s || k.startsWith(s + '.') || s.startsWith(k + '.')) }); },
  theme(t) { theme = t; fire('theme', colorTheme()); }, focus(f) { fire('focus', { focused: f, active: f }); }
};
self.onmessage = e => {
  const d = e.data; if (d.t === 'program') return program(d);
  self.__barnHostUrl = d.src; port = d.port;
  port.onmessage = async m => {
    const x = m.data;
    if (x.r !== undefined) { const w = waiting.get(x.r); if (w) { waiting.delete(x.r); x.e ? w.rej(new Error(x.e)) : w.res(x.v); } return; }
    let v, err; try { v = on[x.m](...(x.a || [])); if (v?.then) v = await v; } catch (q) { err = q?.message || String(q); console.error(q); }
    if (x.id) try { post({ r: x.id, v: v === undefined ? null : plain(v), e: err }); } catch (q) { post({ r: x.id, v: null, e: String(q) }); }
  };
};
