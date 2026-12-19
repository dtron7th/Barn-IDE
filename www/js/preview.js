/* Barn IDE — live preview. A service worker serves project files from IndexedDB
   at ./__preview__/<project>/<path>, so relative links, CSS, JS and fetch() all work.
   Where service workers aren't available it falls back to blob: URLs. */
const Preview = (() => {
  let swReady = false;
  const BRIDGE = `<script>(function(){var P=window.parent!==window?window.parent:window.opener;if(!P)return;
function s(a){try{return typeof a==='string'?a:(a instanceof Error?(a.stack||String(a)):JSON.stringify(a,null,1))}catch(e){return String(a)}}
['log','info','warn','error','debug'].forEach(function(k){var o=console[k];console[k]=function(){try{P.postMessage({barnConsole:1,level:k,args:[].map.call(arguments,s)},'*')}catch(e){}o.apply(console,arguments)}});
addEventListener('error',function(e){console.error((e.message||'Error')+'  ('+String(e.filename||'').split('/').pop()+':'+e.lineno+')')});
addEventListener('unhandledrejection',function(e){console.error('Unhandled promise: '+((e.reason&&e.reason.message)||e.reason))});
addEventListener('message',function(e){if(e.data&&e.data.barnEval){try{var r=(0,eval)(e.data.barnEval);console.log(r)}catch(err){console.error(String(err))}}});
P.postMessage({barnConsole:1,level:'nav',args:[location.pathname]},'*');})();<\/script>`;

  async function init() {
    if (!('serviceWorker' in navigator)) return false;
    try {
      const reg = await navigator.serviceWorker.register('sw.js');
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise(r => { navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }); setTimeout(r, 1500); });
      }
      swReady = !!navigator.serviceWorker.controller;
      reg.update().catch(() => {});
    } catch (e) { console.warn('Service worker unavailable; preview uses blob mode.', e); }
    return swReady;
  }

  const base = pid => new URL(`__preview__/${pid}/`, location.href).href;
  const url = (pid, path) => base(pid) + path.split('/').map(encodeURIComponent).join('/');

  /* Fallback: build blob URLs and rewrite relative references in HTML/CSS */
  let blobs = [];
  function blobSite(files, entry) {
    blobs.forEach(u => URL.revokeObjectURL(u));
    blobs = [];
    const map = new Map();
    const make = (data, type) => { const u = URL.createObjectURL(new Blob([data], { type })); blobs.push(u); return u; };
    const resolve = (from, ref) => {
      if (/^([a-z]+:|\/\/|#|data:)/i.test(ref)) return null;
      const clean = ref.split(/[?#]/)[0];
      const parts = (clean.startsWith('/') ? clean.slice(1) : (dirName(from) ? dirName(from) + '/' : '') + clean).split('/');
      const out = [];
      parts.forEach(p => p === '..' ? out.pop() : (p && p !== '.') && out.push(p));
      return out.join('/');
    };
    for (const [p, r] of files) {
      if (r.stub || /\.(html?|css)$/i.test(p)) continue;
      map.set(p, r.binary ? make(b64ToBytes(r.b64 || ''), mimeOf(p)) : make(r.text || '', mimeOf(p)));
    }
    for (const [p, r] of files) {
      if (!/\.css$/i.test(p) || r.binary) continue;
      const css = (r.text || '').replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, ref) => { const t = resolve(p, ref); return t && map.has(t) ? `url(${map.get(t)})` : m; });
      map.set(p, make(css, 'text/css'));
    }
    const rec = files.get(entry);
    let html = rec ? rec.text || '' : '<p>Not found</p>';
    html = html.replace(/\b(src|href)\s*=\s*(["'])([^"']+)\2/gi, (m, a, q, ref) => { const t = resolve(entry, ref); return t && map.has(t) ? `${a}=${q}${map.get(t)}${q}` : m; });
    html = inject(html);
    return make(html, 'text/html');
  }

  function inject(html) {
    if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, m => m + BRIDGE);
    return BRIDGE + html;
  }

  return { init, url, base, blobSite, inject, BRIDGE, get swReady() { return swReady; } };
})();
