/* Barn IDE — storage. Projects and files live in IndexedDB on the device. */
const Store = (() => {
  let dbp = null;
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const done = t => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error); });

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('barn-ide', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('projects', { keyPath: 'id' });
        const f = d.createObjectStore('files', { keyPath: ['pid', 'path'] });
        f.createIndex('pid', 'pid');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }

  async function all(store, pid) {
    const s = (await open()).transaction(store).objectStore(store);
    return req(pid ? s.index('pid').getAll(pid) : s.getAll());
  }
  async function get(store, key) {
    return req((await open()).transaction(store).objectStore(store).get(key));
  }
  async function putMany(store, vals) {
    const t = (await open()).transaction(store, 'readwrite');
    const s = t.objectStore(store);
    vals.forEach(v => s.put(v));
    return done(t);
  }
  const put = (store, v) => putMany(store, [v]);
  async function del(store, key) {
    const t = (await open()).transaction(store, 'readwrite');
    t.objectStore(store).delete(key);
    return done(t);
  }
  async function delProject(pid) {
    const d = await open();
    const t = d.transaction(['projects', 'files'], 'readwrite');
    t.objectStore('projects').delete(pid);
    const idx = t.objectStore('files').index('pid');
    idx.openKeyCursor(IDBKeyRange.only(pid)).onsuccess = e => {
      const c = e.target.result;
      if (c) { t.objectStore('files').delete(c.primaryKey); c.continue(); }
    };
    return done(t);
  }

  /* Debounced file writes, so typing doesn't hammer the database */
  const pending = new Map();
  let timer = null;
  function queue(rec) {
    pending.set(rec.pid + '\u0000' + rec.path, rec);
    clearTimeout(timer);
    timer = setTimeout(flush, 350);
  }
  async function flush() {
    clearTimeout(timer);
    if (!pending.size) return;
    const vals = [...pending.values()];
    pending.clear();
    const clean = vals.map(({ model, ...r }) => r);
    try { await putMany('files', clean); } catch (e) { console.error('Save failed', e); }
  }
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => document.hidden && flush());

  /* installed extensions: one record in its own database */
  async function extList(v) {
    const d = await new Promise((res, rej) => { const r = indexedDB.open('barn-ext-list', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const t = d.transaction('kv', v ? 'readwrite' : 'readonly'), s = t.objectStore('kv');
    try { if (!v) return await req(s.get('installed')); s.put(v, 'installed'); await done(t); } finally { d.close(); }
  }

  return { extList, open, all, get, put, putMany, del, delProject, queue, flush };
})();

/* Small helpers shared by every module */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const extOf = p => { const m = /\.([^./]+)$/.exec(p); return m ? m[1].toLowerCase() : ''; };
const baseName = p => p.split('/').pop();
const dirName = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
const b64ToBytes = b64 => Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0));
function bytesToB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const BINARY_EXT = new Set('png jpg jpeg gif webp ico bmp avif tif tiff psd mp3 wav ogg m4a flac mp4 webm mov avi mkv pdf zip gz tgz rar 7z apk aab exe dll so dylib wasm ttf otf woff woff2 eot glb fbx blend obj3 bin dat unitypackage jar class pyc'.split(' '));
const IMAGE_EXT = new Set('png jpg jpeg gif webp ico bmp svg avif'.split(' '));
const MIME = {
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', bmp: 'image/bmp',
  txt: 'text/plain', md: 'text/markdown', xml: 'application/xml', wasm: 'application/wasm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
  mp4: 'video/mp4', webm: 'video/webm', pdf: 'application/pdf', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
  glb: 'model/gltf-binary', gltf: 'model/gltf+json', csv: 'text/csv', webmanifest: 'application/manifest+json'
};
const mimeOf = p => MIME[extOf(p)] || 'application/octet-stream';
