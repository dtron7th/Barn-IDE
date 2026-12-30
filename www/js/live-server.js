/* Barn IDE — Go Live in Chrome. The Android app runs a small web server (LiveServer.java) that only this
   device can reach. This file gives it the project's files, keeps them up to date and reloads the page
   in Chrome after a save. It stays on while other apps are open (LiveService.java). The web version of Barn IDE has no server and uses Live Preview instead. */
const LiveServer = (() => {
  const Cap = window.Capacitor;
  const Native = Cap?.isNativePlatform?.() && Cap.isPluginAvailable?.('LiveServer') ? Cap.registerPlugin('LiveServer') : null;
  let port = 0, busy = false, timer;
  const subs = new Set(), tell = () => subs.forEach(f => f());
  const enabled = () => !!Native && Settings.get('livePreview.goLive') !== 'barn';
  const send = (path, r) => Native.put(r.binary ? { path, b64: r.b64 || '' } : { path, text: IDE.getText(path) });

  /* files of a cloned repo that weren't downloaded yet are fetched first */
  async function sendAll() {
    const stubs = [...IDE.files].filter(([, r]) => r.stub).map(([p]) => p).slice(0, 400);
    if (stubs.length) {
      IDE.toast(`Getting ${stubs.length} file${stubs.length > 1 ? 's' : ''} from GitHub…`);
      await Promise.all(Array.from({ length: 6 }, async () => { while (stubs.length) await IDE.fetchFile(stubs.shift()).catch(() => {}); }));
    }
    for (const [p, r] of [...IDE.files]) if (!r.stub) await send(p, r).catch(e => console.warn('live server', p, e));
  }
  async function start(path) {
    if (!Native || busy) return;
    const page = IDE.pickHtml(path);
    if (!page) return IDE.toast('Add an .html file to go live', 'err');
    busy = true;
    try {
      await IDE.saveAll();
      if (!port) {
        const r = await Native.start({ port: +Settings.get('liveServer.settings.port') || 5500, ask: true });
        await sendAll(); port = r.port; tell();
      }
      await Native.open({ path: page.split('/').map(encodeURIComponent).join('/'), beside: Settings.get('livePreview.goLive') === 'beside' });
    } catch (e) { IDE.toast('Could not go live: ' + (e.message || e), 'err', 6000); if (!port) Native.stop().catch(() => {}); }
    finally { busy = false; }
  }
  async function stop() { if (!port) return; port = 0; clearTimeout(timer); tell(); await Native.stop().catch(() => {}); IDE.toast('Live server stopped'); }
  const reload = () => { if (!Settings.get('livePreview.autoRefresh')) return; clearTimeout(timer); timer = setTimeout(() => port && Native.reload().catch(() => {}), 120); };

  function init() {
    /* turned off with the Stop button in the notification */
    Native?.addListener('stopped', () => { if (!port) return; port = 0; clearTimeout(timer); tell(); IDE.toast('Live server stopped'); });
    /* Android closed the app's window but the server stayed on: use it again */
    Native?.status().then(async r => {
      if (!r.port || port) return;
      port = r.port; tell();
      await Native.start({ port }); await sendAll(); reload();
    }).catch(() => {});
    IDE.on('file', (op, p) => {
      if (!port) return;
      const r = IDE.files.get(p);
      (op === 'delete' || !r ? Native.remove({ path: p }) : send(p, r)).then(reload, () => {});
    });
    /* another project, or files pulled from GitHub: serve those instead */
    IDE.on('project', async () => {
      if (!port) return;
      try { await Native.start({ port }); await sendAll(); reload(); } catch {}
    });
  }
  return { init, start, stop, enabled, available: !!Native, onChange: f => { subs.add(f); return () => subs.delete(f); }, get port() { return port; } };
})();
