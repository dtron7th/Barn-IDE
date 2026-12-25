/* Barn IDE service worker: offline app shell + live preview server. */
const VERSION = 'barn-v13';
const SHELL = ['./', './index.html', './css/barn.css', './js/store.js', './js/config.js', './js/account.js', './js/usage.js', './js/graph-parse.js', './js/graph-lib.js', './js/graph.js', './js/live-server.js', './js/ext-runtime.js', './js/extensions.js', './js/settings.js', './js/settings-ui.js', './js/github.js', './js/preview.js', './js/terminal.js',
  './js/agent.js', './js/android.js', './js/updater.js', './js/splash.js', './splash.jpg', './js/app.js', './manifest.webmanifest', './icons/barn.svg', './icons/icon-192.png', './icons/icon-512.png'];
const CDN = /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)\//;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION && k !== 'barn-cdn') await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin === location.origin && url.pathname.includes('/__preview__/')) return e.respondWith(servePreview(url));
  if (e.request.method !== 'GET') return;
  if (CDN.test(url.href)) {
    e.respondWith(caches.open('barn-cdn').then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok || r.type === 'opaque') c.put(e.request, r.clone());
      return r;
    }));
    return;
  }
  if (url.origin === location.origin) {
    /* Network first so updates arrive; cache when offline */
    e.respondWith(fetch(e.request).then(r => {
      if (r.ok) caches.open(VERSION).then(c => c.put(e.request, r.clone()));
      return r;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html'))));
  }
});

/* ---- preview: read files straight from the IDE's IndexedDB ---- */
let dbp;
function db() {
  return dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('barn-ide', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('projects', { keyPath: 'id' });
      d.createObjectStore('files', { keyPath: ['pid', 'path'] }).createIndex('pid', 'pid');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function getFile(pid, path) {
  const d = await db();
  return new Promise(res => {
    const r = d.transaction('files').objectStore('files').get([pid, path]);
    r.onsuccess = () => res(r.result || null);
    r.onerror = () => res(null);
  });
}
const MIME = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon',
  txt: 'text/plain', md: 'text/plain', xml: 'application/xml', wasm: 'application/wasm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
  mp4: 'video/mp4', webm: 'video/webm', pdf: 'application/pdf', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
  glb: 'model/gltf-binary', gltf: 'model/gltf+json', csv: 'text/csv', webmanifest: 'application/manifest+json' };
const mime = p => MIME[(/\.([^./]+)$/.exec(p) || [])[1]?.toLowerCase()] || 'application/octet-stream';

const BRIDGE = `<script>(function(){var P=window.parent!==window?window.parent:window.opener;if(!P)return;
function s(a){try{return typeof a==='string'?a:(a instanceof Error?(a.stack||String(a)):JSON.stringify(a,null,1))}catch(e){return String(a)}}
['log','info','warn','error','debug'].forEach(function(k){var o=console[k];console[k]=function(){try{P.postMessage({barnConsole:1,level:k,args:[].map.call(arguments,s)},'*')}catch(e){}o.apply(console,arguments)}});
addEventListener('error',function(e){console.error((e.message||'Error')+'  ('+String(e.filename||'').split('/').pop()+':'+e.lineno+')')});
addEventListener('unhandledrejection',function(e){console.error('Unhandled promise: '+((e.reason&&e.reason.message)||e.reason))});
addEventListener('message',function(e){if(e.data&&e.data.barnEval){try{var r=(0,eval)(e.data.barnEval);console.log(r)}catch(err){console.error(String(err))}}});
P.postMessage({barnConsole:1,level:'nav',args:[location.pathname]},'*');})();<\/script>`;

async function servePreview(url) {
  const after = url.pathname.split('/__preview__/')[1] || '';
  const slash = after.indexOf('/');
  const pid = decodeURIComponent(slash < 0 ? after : after.slice(0, slash));
  let path = slash < 0 ? '' : after.slice(slash + 1).split('/').map(decodeURIComponent).join('/');
  const tries = path === '' || path.endsWith('/') ? [path + 'index.html'] : [path, path + '.html', path + '/index.html'];
  let rec = null, hit = '';
  for (const t of tries) { rec = await getFile(pid, t); if (rec) { hit = t; break; } }
  if (!rec) {
    return new Response(`<!doctype html><meta charset=utf-8><body style="font:15px system-ui;padding:24px;color:#444">
      <h2>404 — ${path.replace(/[<>&]/g, '')} isn't in this project</h2><p>Create the file in Barn IDE, then reload the preview.</p>${BRIDGE}`,
      { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
  if (rec.stub) return new Response('File not downloaded yet — open it in Barn IDE first.', { status: 404 });
  const type = mime(hit);
  const headers = { 'Content-Type': type + (/^text|json|svg|javascript/.test(type) ? '; charset=utf-8' : ''), 'Cache-Control': 'no-store' };
  if (rec.binary) {
    const bin = atob(rec.b64 || '');
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Response(bytes, { headers });
  }
  let body = rec.text || '';
  if (type === 'text/html') body = /<head[^>]*>/i.test(body) ? body.replace(/<head[^>]*>/i, m => m + BRIDGE) : BRIDGE + body;
  return new Response(body, { headers });
}
