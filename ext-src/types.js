/* Barn IDE extension host — the value classes and enums of the VS Code extension API. */
import { URI, Utils } from 'vscode-uri';
export const Uri = URI;
URI.joinPath = Utils.joinPath;
export class Position {
  constructor(l, c) { if (l < 0 || c < 0) throw new Error('illegal argument'); this.line = l; this.character = c; }
  isBefore(o) { return this.compareTo(o) < 0; } isBeforeOrEqual(o) { return this.compareTo(o) <= 0; } isAfter(o) { return this.compareTo(o) > 0; } isAfterOrEqual(o) { return this.compareTo(o) >= 0; } isEqual(o) { return this.compareTo(o) === 0; }
  compareTo(o) { return this.line - o.line || this.character - o.character; }
  translate(l = 0, c = 0) { if (l && typeof l === 'object') { c = l.characterDelta || 0; l = l.lineDelta || 0; } return new Position(this.line + l, this.character + c); }
  with(l = this.line, c = this.character) { if (l && typeof l === 'object') { c = l.character ?? this.character; l = l.line ?? this.line; } return new Position(l, c); }
  static isPosition(o) { return !!o && typeof o.line === 'number' && typeof o.character === 'number'; }
}
const pos = p => p instanceof Position ? p : new Position(p.line, p.character);
export class Range {
  constructor(a, b, c, d) { if (typeof a === 'number') { a = new Position(a, b); b = new Position(c, d); } else { a = pos(a); b = pos(b); } if (a.isAfter(b)) [a, b] = [b, a]; this.start = a; this.end = b; }
  get isEmpty() { return this.start.isEqual(this.end); } get isSingleLine() { return this.start.line === this.end.line; }
  contains(o) { return Range.isRange(o) ? this.contains(o.start) && this.contains(o.end) : !pos(o).isBefore(this.start) && !pos(o).isAfter(this.end); }
  isEqual(o) { return this.start.isEqual(o.start) && this.end.isEqual(o.end); }
  intersection(o) { const s = this.start.isAfter(o.start) ? this.start : o.start, e = this.end.isBefore(o.end) ? this.end : o.end; return s.isAfter(e) ? undefined : new Range(s, e); }
  union(o) { return new Range(this.start.isBefore(o.start) ? this.start : o.start, this.end.isAfter(o.end) ? this.end : o.end); }
  with(s = this.start, e = this.end) { if (s && !('line' in s)) { e = s.end || this.end; s = s.start || this.start; } return new Range(s, e); }
  toJSON() { return [this.start, this.end]; }
  static isRange(o) { return !!o && Position.isPosition(o.start) && Position.isPosition(o.end); }
}
export class Selection extends Range {
  constructor(a, b, c, d) { super(a, b, c, d); if (typeof a === 'number') { a = new Position(a, b); b = new Position(c, d); } this.anchor = pos(a); this.active = pos(b); }
  get isReversed() { return this.anchor.isAfter(this.active); }
}
export class Disposable { constructor(f) { this.f = f; } dispose() { const f = this.f; this.f = null; f && f(); } static from(...d) { return new Disposable(() => d.forEach(x => x && x.dispose())); } }
if (Symbol.dispose) Disposable.prototype[Symbol.dispose] = Disposable.prototype.dispose;
export class EventEmitter {
  constructor() { this.l = new Set(); this.event = (f, self, subs) => { const h = self ? f.bind(self) : f, w = { h }; this.l.add(w); const d = new Disposable(() => this.l.delete(w)); if (Array.isArray(subs)) subs.push(d); return d; }; }
  fire(e) { for (const w of [...this.l]) try { const r = w.h(e); r?.catch?.(x => console.error(x)); } catch (x) { console.error(x); } }
  dispose() { this.l.clear(); }
}
const never = () => new Disposable(() => {});
export class CancellationTokenSource {
  constructor() { const e = new EventEmitter(); this.e = e; this.token = { isCancellationRequested: false, onCancellationRequested: e.event }; }
  cancel() { if (!this.token.isCancellationRequested) { this.token.isCancellationRequested = true; this.e.fire(); } } dispose() { this.e.dispose(); }
}
export const None = { isCancellationRequested: false, onCancellationRequested: never };
export class Location { constructor(uri, r) { this.uri = uri; this.range = Range.isRange(r) ? r : new Range(r, r); } }
export class TextEdit {
  constructor(range, newText) { this.range = range; this.newText = newText; }
  static replace(r, t) { return new TextEdit(r, t); } static insert(p, t) { return new TextEdit(new Range(p, p), t); } static delete(r) { return new TextEdit(r, ''); } static setEndOfLine(e) { const t = new TextEdit(new Range(0, 0, 0, 0), ''); t.newEol = e; return t; }
}
export class SnippetTextEdit { constructor(r, s) { this.range = r; this.snippet = s; } static replace(r, s) { return new SnippetTextEdit(r, s); } static insert(p, s) { return new SnippetTextEdit(new Range(p, p), s); } }
export class WorkspaceEdit {
  constructor() { this.ops = []; }
  add(uri, e) { this.ops.push({ t: 'edit', uri, e }); } replace(u, r, t) { this.add(u, new TextEdit(r, t)); } insert(u, p, t) { this.add(u, TextEdit.insert(p, t)); } delete(u, r) { this.add(u, TextEdit.delete(r)); }
  set(u, es) { this.ops = this.ops.filter(o => !(o.t === 'edit' && String(o.uri) === String(u))); (es || []).forEach(e => this.add(u, Array.isArray(e) ? e[0] : e)); }
  get(u) { return this.ops.filter(o => o.t === 'edit' && String(o.uri) === String(u)).map(o => o.e); } has(u) { return this.get(u).length > 0; }
  entries() { const m = new Map(); for (const o of this.ops) if (o.t === 'edit') { const k = String(o.uri); if (!m.has(k)) m.set(k, [o.uri, []]); m.get(k)[1].push(o.e); } return [...m.values()]; }
  createFile(uri, o) { this.ops.push({ t: 'create', uri, o }); } deleteFile(uri, o) { this.ops.push({ t: 'delete', uri, o }); } renameFile(uri, to, o) { this.ops.push({ t: 'rename', uri, to, o }); } get size() { return this.ops.length; }
}
export class SnippetString {
  constructor(v = '') { this.value = v; this.n = 1; }
  static esc(s) { return String(s).replace(/[$}\\]/g, '\\$&'); }
  appendText(s) { this.value += SnippetString.esc(s); return this; } appendTabstop(n = this.n++) { this.value += '$' + n; return this; }
  appendPlaceholder(v, n = this.n++) { if (typeof v === 'function') { const s = new SnippetString(); s.n = this.n; v(s); this.n = s.n; v = s.value; } else v = SnippetString.esc(v); this.value += `\${${n}:${v}}`; return this; }
  appendChoice(a, n = this.n++) { this.value += `\${${n}|${a.map(x => x.replace(/[|\\,]/g, '\\$&')).join(',')}|}`; return this; }
  appendVariable(n, d) { this.value += `\${${n}${d ? ':' + (typeof d === 'string' ? SnippetString.esc(d) : '') : ''}}`; return this; }
}
export class MarkdownString {
  constructor(v = '', icons = false) { this.value = v; this.supportThemeIcons = icons; }
  appendText(s) { this.value += s.replace(/[\\`*_{}[\]()#+\-!~]/g, '\\$&').replace(/\n/g, '\n\n'); return this; } appendMarkdown(s) { this.value += s; return this; } appendCodeblock(c, l = '') { this.value += `\n\`\`\`${l}\n${c}\n\`\`\`\n`; return this; }
}
export class Diagnostic { constructor(range, message, severity = 0) { this.range = range; this.message = message; this.severity = severity; } }
export class DiagnosticRelatedInformation { constructor(l, m) { this.location = l; this.message = m; } }
export class CompletionItem { constructor(label, kind) { this.label = label; this.kind = kind; } }
export class CompletionList { constructor(items = [], inc = false) { this.items = items; this.isIncomplete = inc; } }
export class InlineCompletionItem { constructor(t, r, c) { this.insertText = t; this.range = r; this.command = c; } }
export class InlineCompletionList { constructor(i) { this.items = i; } }
export class Hover { constructor(c, r) { this.contents = Array.isArray(c) ? c : [c]; this.range = r; } }
export class CodeActionKind {
  constructor(v) { this.value = v; } append(s) { return new CodeActionKind(this.value ? this.value + '.' + s : s); } contains(o) { return this.value === '' || o.value === this.value || o.value.startsWith(this.value + '.'); } intersects(o) { return this.contains(o) || o.contains(this); }
}
Object.assign(CodeActionKind, Object.fromEntries(Object.entries({ Empty: '', QuickFix: 'quickfix', Refactor: 'refactor', RefactorExtract: 'refactor.extract', RefactorInline: 'refactor.inline', RefactorMove: 'refactor.move', RefactorRewrite: 'refactor.rewrite', Source: 'source', SourceOrganizeImports: 'source.organizeImports', SourceFixAll: 'source.fixAll', Notebook: 'notebook' }).map(([k, v]) => [k, new CodeActionKind(v)])));
export class CodeAction { constructor(t, k) { this.title = t; this.kind = k; } }
export class CodeLens { constructor(r, c) { this.range = r; this.command = c; } get isResolved() { return !!this.command; } }
export class DocumentSymbol { constructor(n, d, k, r, s) { this.name = n; this.detail = d; this.kind = k; this.range = r; this.selectionRange = s; this.children = []; } }
export class SymbolInformation { constructor(n, k, c, l, u) { this.name = n; this.kind = k; if (l instanceof Location) { this.containerName = c; this.location = l; } else { this.containerName = u || ''; this.location = c instanceof Location ? c : new Location(l, c); } } }
export class DocumentHighlight { constructor(r, k = 0) { this.range = r; this.kind = k; } }
export class DocumentLink { constructor(r, t) { this.range = r; this.target = t; } }
export class Color { constructor(r, g, b, a) { Object.assign(this, { red: r, green: g, blue: b, alpha: a }); } }
export class ColorInformation { constructor(r, c) { this.range = r; this.color = c; } }
export class ColorPresentation { constructor(l) { this.label = l; } }
export class FoldingRange { constructor(s, e, k) { this.start = s; this.end = e; this.kind = k; } }
export class SelectionRange { constructor(r, p) { this.range = r; this.parent = p; } }
export class SignatureHelp { constructor() { this.signatures = []; this.activeSignature = 0; this.activeParameter = 0; } }
export class SignatureInformation { constructor(l, d) { this.label = l; this.documentation = d; this.parameters = []; } }
export class ParameterInformation { constructor(l, d) { this.label = l; this.documentation = d; } }
export class InlayHint { constructor(p, l, k) { this.position = p; this.label = l; this.kind = k; } }
export class InlayHintLabelPart { constructor(v) { this.value = v; } }
export class LinkedEditingRanges { constructor(r, w) { this.ranges = r; this.wordPattern = w; } }
export class SemanticTokensLegend { constructor(t, m = []) { this.tokenTypes = t; this.tokenModifiers = m; } }
export class SemanticTokens { constructor(d, id) { this.data = d; this.resultId = id; } }
export class SemanticTokensBuilder {
  constructor(l) { this.legend = l; this.t = []; }
  push(a, b, c, d, e) { if (Range.isRange(a)) { const m = (c || []).reduce((x, y) => x | 1 << this.legend.tokenModifiers.indexOf(y), 0); this.t.push([a.start.line, a.start.character, a.end.character - a.start.character, this.legend.tokenTypes.indexOf(b), m]); } else this.t.push([a, b, c, d, e || 0]); }
  build(id) { this.t.sort((x, y) => x[0] - y[0] || x[1] - y[1]); const o = []; let l = 0, c = 0; for (const [L, C, n, k, m] of this.t) { o.push(L - l, L === l ? C - c : C, n, k, m); l = L; c = C; } return new SemanticTokens(new Uint32Array(o), id); }
}
export class ThemeColor { constructor(id) { this.id = id; } }
export class ThemeIcon { constructor(id, c) { this.id = id; this.color = c; } }
ThemeIcon.File = new ThemeIcon('file'); ThemeIcon.Folder = new ThemeIcon('folder');
export class TreeItem { constructor(l, s = 0) { if (l && typeof l === 'object' && l.path !== undefined && l.scheme) this.resourceUri = l; else this.label = l; this.collapsibleState = s; } }
export class RelativePattern { constructor(b, p) { this.baseUri = typeof b === 'string' ? URI.file(b) : b.uri || b; this.base = this.baseUri.fsPath; this.pattern = p; } }
export class FileSystemError extends Error {
  constructor(m, code = 'Unknown') { super(m && m.toString ? m.toString() : String(m || code)); this.code = code; this.name = code + ' (FileSystemError)'; }
}
for (const k of ['FileNotFound', 'FileExists', 'FileNotADirectory', 'FileIsADirectory', 'NoPermissions', 'Unavailable']) FileSystemError[k] = m => new FileSystemError(m, k);
export class CancellationError extends Error { constructor() { super('Canceled'); this.name = 'Canceled'; } }
export class Task { constructor(d, scope, name, source, ex, pm) { Object.assign(this, { definition: d, scope, name, source, execution: ex, problemMatchers: pm || [], presentationOptions: {}, runOptions: {} }); } }
const bag = (...names) => class { constructor(...a) { names.forEach((n, i) => { this[n] = a[i]; }); } };
export const ShellExecution = bag('commandLine', 'args', 'options'), ProcessExecution = bag('process', 'args', 'options'), CustomExecution = bag('callback'), EvaluatableExpression = bag('range', 'expression'), CallHierarchyItem = bag('kind', 'name', 'detail', 'uri', 'range', 'selectionRange'),
  CallHierarchyIncomingCall = bag('from', 'fromRanges'), CallHierarchyOutgoingCall = bag('to', 'fromRanges'), TypeHierarchyItem = bag('kind', 'name', 'detail', 'uri', 'range', 'selectionRange'), DebugAdapterExecutable = bag('command', 'args', 'options'), DebugAdapterServer = bag('port', 'host'), DebugAdapterInlineImplementation = bag('implementation'), Breakpoint = bag('enabled', 'condition'), SourceBreakpoint = bag('location', 'enabled', 'condition'), FunctionBreakpoint = bag('functionName', 'enabled'),
  TestMessage = bag('message'), TestTag = bag('id'), TestRunRequest = bag('include', 'exclude', 'profile'), NotebookCellData = bag('kind', 'value', 'languageId'), NotebookData = bag('cells'), NotebookCellOutput = bag('items', 'metadata'), NotebookCellOutputItem = bag('data', 'mime'), NotebookRange = bag('start', 'end'), NotebookEdit = bag('range', 'newCells'), FileDecoration = bag('badge', 'tooltip', 'color'), DocumentDropEdit = bag('insertText'), DocumentPasteEdit = bag('insertText', 'title', 'kind'), DataTransferItem = bag('value'), QuickInputButtons = { Back: { iconPath: new ThemeIcon('arrow-left') } },
  TabInputText = bag('uri'), TabInputTextDiff = bag('original', 'modified'), TabInputWebview = bag('viewType'), TabInputCustom = bag('uri', 'viewType'), TabInputNotebook = bag('uri', 'notebookType'), TabInputNotebookDiff = bag('original', 'modified'), TabInputTerminal = bag(), TerminalLink = bag('startIndex', 'length', 'tooltip'), TerminalProfile = bag('options'), TelemetryTrustedValue = bag('value'), DebugThread = bag('session', 'threadId'), DebugStackFrame = bag('session', 'threadId', 'frameId'),
  InlineValueText = bag('range', 'text'), InlineValueVariableLookup = bag('range', 'variableName'), InlineValueEvaluatableExpression = bag('range', 'expression'), DocumentDropOrPasteEditKind = CodeActionKind, LanguageModelTextPart = bag('value'), LanguageModelToolResult = bag('content'), LanguageModelToolCallPart = bag('callId', 'name', 'input'), LanguageModelToolResultPart = bag('callId', 'content'), LanguageModelChatMessage = Object.assign(bag('role', 'content'), { User: c => ({ role: 1, content: c }), Assistant: c => ({ role: 2, content: c }) }), McpStdioServerDefinition = bag('label', 'command', 'args', 'env'), McpHttpServerDefinition = bag('label', 'uri', 'headers');
export class DataTransfer { constructor() { this.m = new Map(); } get(k) { return this.m.get(k); } set(k, v) { this.m.set(k, v); } forEach(f) { this.m.forEach((v, k) => f(v, k)); } [Symbol.iterator]() { return this.m[Symbol.iterator](); } }
const E = (s, from = 0) => { const o = {}; s.split(' ').forEach((k, i) => { o[k] = i + from; o[i + from] = k; }); return o; };
export const DiagnosticSeverity = E('Error Warning Information Hint'), DiagnosticTag = E('Unnecessary Deprecated', 1), CompletionItemKind = E('Text Method Function Constructor Field Variable Class Interface Module Property Unit Value Enum Keyword Snippet Color File Reference Folder EnumMember Constant Struct Event Operator TypeParameter'), CompletionItemTag = { Deprecated: 1 }, CompletionTriggerKind = E('Invoke TriggerCharacter TriggerForIncompleteCompletions'),
  SymbolKind = E('File Module Namespace Package Class Method Property Field Constructor Enum Interface Function Variable Constant String Number Boolean Array Object Key Null EnumMember Struct Event Operator TypeParameter'), SymbolTag = { Deprecated: 1 }, DocumentHighlightKind = E('Text Read Write'), FoldingRangeKind = E('Comment Imports Region', 1), SignatureHelpTriggerKind = E('Invoke TriggerCharacter ContentChange', 1), InlayHintKind = E('Type Parameter', 1), CodeActionTriggerKind = E('Invoke Automatic', 1), InlineCompletionTriggerKind = E('Invoke Automatic'),
  EndOfLine = E('LF CRLF', 1), IndentAction = E('None Indent IndentOutdent Outdent'), ViewColumn = { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3, Four: 4, Five: 5, Six: 6, Seven: 7, Eight: 8, Nine: 9 }, StatusBarAlignment = E('Left Right', 1), TextEditorRevealType = E('Default InCenter InCenterIfOutsideViewport AtTop'), TextEditorCursorStyle = E('Line Block Underline LineThin BlockOutline UnderlineThin', 1), TextEditorLineNumbersStyle = E('Off On Relative Interval'), TextEditorSelectionChangeKind = E('Keyboard Mouse Command', 1),
  OverviewRulerLane = { Left: 1, Center: 2, Right: 4, Full: 7 }, DecorationRangeBehavior = E('OpenOpen ClosedClosed OpenClosed ClosedOpen'), ConfigurationTarget = E('Global Workspace WorkspaceFolder', 1), ProgressLocation = { SourceControl: 1, Window: 10, Notification: 15 }, TreeItemCollapsibleState = E('None Collapsed Expanded'), TreeItemCheckboxState = E('Unchecked Checked'), FileType = { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 }, FileChangeType = E('Changed Created Deleted', 1), FilePermission = { Readonly: 1 },
  TextDocumentSaveReason = E('Manual AfterDelay FocusOut', 1), TextDocumentChangeReason = E('Undo Redo', 1), ColorThemeKind = E('Light Dark HighContrast HighContrastLight', 1), ExtensionKind = E('UI Workspace', 1), ExtensionMode = E('Production Development Test', 1), UIKind = E('Desktop Web', 1), LogLevel = E('Off Trace Debug Info Warning Error'), QuickPickItemKind = { Separator: -1, Default: 0 }, InputBoxValidationSeverity = E('Info Warning Error', 1), TaskScope = E('Global Workspace', 1), TaskRevealKind = E('Always Silent Never', 1), TaskPanelKind = E('Shared Dedicated New', 1),
  ShellQuoting = E('Escape Strong Weak', 1), CommentMode = E('Editing Preview'), CommentThreadCollapsibleState = E('Collapsed Expanded'), CommentThreadState = E('Unresolved Resolved'), DebugConsoleMode = E('Separate MergeWithParent'), DebugConfigurationProviderTriggerKind = E('Initial Dynamic', 1), TestRunProfileKind = E('Run Debug Coverage', 1), NotebookCellKind = E('Markup Code', 1), NotebookControllerAffinity = E('Default Preferred', 1), NotebookEditorRevealType = E('Default InCenter InCenterIfOutsideViewport AtTop'), NotebookCellStatusBarAlignment = E('Left Right', 1), EnvironmentVariableMutatorType = E('Replace Append Prepend', 1), TerminalLocation = E('Panel Editor', 1), TerminalExitReason = E('Unknown Shutdown Process User Extension'), LanguageStatusSeverity = E('Information Warning Error'), LanguageModelChatMessageRole = E('User Assistant', 1), ChatResultFeedbackKind = E('Unhelpful Helpful'), SyntaxTokenType = E('Other Comment String RegEx'), DocumentPasteTriggerKind = E('Automatic PasteAs'), PartialAcceptTriggerKind = E('Unknown Word Line Suggest');
export const TaskGroup = Object.assign(class { constructor(id, l) { this.id = id; this.label = l; } }, { Build: { id: 'build' }, Clean: { id: 'clean' }, Rebuild: { id: 'rebuild' }, Test: { id: 'test' } });
