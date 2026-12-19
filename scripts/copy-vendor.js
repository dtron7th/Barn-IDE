// Copies the editor engine (Monaco), its icons (Codicons) and JSZip into www/vendor,
// so the Android app works offline from the first start. Runs as part of "npm run sync".
const fs = require('fs'), path = require('path');
const nm = p => path.join(__dirname, '..', 'node_modules', p);
const out = p => path.join(__dirname, '..', 'www', 'vendor', p);
const copy = (from, to, skip = () => false) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true, filter: f => !skip(f) });
};
fs.rmSync(out(''), { recursive: true, force: true });
copy(nm('monaco-editor/min'), out('monaco/min'), f => f.endsWith('.map'));
copy(nm('monaco-editor/LICENSE'), out('monaco/LICENSE'));
for (const f of ['codicon.css', 'codicon.ttf']) copy(nm('@vscode/codicons/dist/' + f), out('codicons/' + f));
copy(nm('jszip/dist/jszip.min.js'), out('jszip/jszip.min.js'));
console.log('vendor files copied to www/vendor');
