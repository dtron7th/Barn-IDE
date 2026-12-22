/* Syntax coloring from an extension's TextMate grammars, for languages the editor doesn't know. */
import { Registry, parseRawGrammar, INITIAL } from 'vscode-textmate';
import { loadWASM, OnigScanner, OnigString } from 'vscode-oniguruma';
let ready;
window.BarnGrammar = {
  /* grammars: [{ scopeName, text, isJson }] · returns a Monaco tokens provider · map: TextMate scopes → token name */
  async provider(grammars, scope, wasmUrl, map) {
    ready ||= fetch(wasmUrl).then(r => r.arrayBuffer()).then(b => loadWASM(b)); await ready;
    const reg = new Registry({ onigLib: Promise.resolve({ createOnigScanner: p => new OnigScanner(p), createOnigString: s => new OnigString(s) }), loadGrammar: async s => { const g = grammars.find(x => x.scopeName === s); return g ? parseRawGrammar(g.text, g.json ? 'g.json' : 'g.plist') : null; } });
    const g = await reg.loadGrammar(scope); if (!g) return null;
    class St { constructor(s) { this.s = s; } clone() { return new St(this.s); } equals(o) { return o && o.s === this.s; } }
    return { getInitialState: () => new St(INITIAL), tokenize(line, st) { if (line.length > 5000) return { endState: st, tokens: [{ startIndex: 0, scopes: '' }] }; const r = g.tokenizeLine(line, st.s, 200); return { endState: new St(r.ruleStack), tokens: r.tokens.map(t => ({ startIndex: t.startIndex, scopes: map(t.scopes) })) }; } };
  }
};
