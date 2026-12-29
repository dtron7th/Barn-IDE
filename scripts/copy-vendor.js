// Copies the editor engine (Monaco), its icons (Codicons) and JSZip into www/vendor, and builds the
// extension host (ext-src/) there, so the Android app works offline from the first start.
// Runs as part of "npm run sync".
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
// Capacitor's page side: it gives the page Capacitor.registerPlugin, which every Android feature uses
copy(nm('@capacitor/core/dist/capacitor.js'), out('capacitor/capacitor.js'));
copy(nm('vscode-oniguruma/release/onig.wasm'), out('ext/onig.wasm'));
// Node's own module names → their browser versions
const alias = { events: 'events/', buffer: 'buffer/', util: 'util/', stream: 'stream-browserify', url: 'url/', assert: 'assert/', string_decoder: 'string_decoder/', path: 'path-browserify', crypto: 'crypto-browserify', zlib: 'browserify-zlib', querystring: 'querystring-es3' };
require('esbuild').buildSync({
  entryPoints: { host: path.join(__dirname, '../ext-src/host.js'), grammar: path.join(__dirname, '../ext-src/grammar.js') },
  bundle: true, minify: true, format: 'iife', platform: 'browser', mainFields: ['browser', 'module', 'main'], target: 'es2022', outdir: out('ext'), alias, legalComments: 'linked',
  define: { global: 'globalThis' }, inject: [path.join(__dirname, '../ext-src/globals.js')], logLevel: 'warning'
});
console.log('vendor files copied to www/vendor');
