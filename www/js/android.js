/* Barn IDE — Android bridge for the Google Play app (Capacitor).
   Gives the app the same window.BarnAndroid the first hand-built APK had: Save dialogs,
   folder import and the back button. Does nothing in a web browser. */
(() => {
  const Cap = window.Capacitor;
  if (!(Cap && Cap.isNativePlatform && Cap.isNativePlatform())) return;
  const Files = Cap.registerPlugin('BarnFiles');
  const App = Cap.registerPlugin('App');
  window.BarnAndroid = {
    saveFile(name, mime, b64) {
      Files.saveFile({ name, mime: mime || 'application/octet-stream', data: b64 })
        .then(r => { if (!r.cancelled) window.__barnSaved?.(name, !!r.saved); })
        .catch(() => window.__barnSaved?.(name, false));
    },
    async pickFolder() {
      const h = await Files.addListener('folderFile', f => window.__barnFolderFile?.(f.path, f.data, f.n, f.total));
      try { const r = await Files.pickFolder(); window.__barnFolderDone?.(r.cancelled ? null : r.name, null); }
      catch (e) { window.__barnFolderDone?.(null, 'Couldn\'t read that folder: ' + (e.message || e)); }
      finally { h.remove(); }
    },
    version() { return 'play'; }
  };
  /* back button: close what's on top first, otherwise send Barn IDE to the background */
  App.addListener('backButton', () => { if (!(window.__barnBack && window.__barnBack())) App.minimizeApp(); });
  /* save unsaved edits when the app goes to the background */
  App.addListener('pause', () => { try { window.IDE?.cmd?.('file.saveAll'); } catch {} });
})();
