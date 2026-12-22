/* Barn IDE — updates, like the Snippet Tool and Open Earth.
   GitHub builds every push. In the app from Google Play, the update window asks Google Play for the
   newer version and installs it in the app. A copy installed another way (an APK from GitHub)
   checks the repo's latest GitHub release instead and downloads that APK. The web version updates
   from the website itself (its service worker). Checks run every start (setting: Update: Mode). */
const Updater = (() => {
  const REPO = 'dtron7th/Barn-IDE';
  const WEB_VERSION = '1.2.0';
  const LEGACY_BUILD = 2;              // the first hand-built APK (1.1) had versionCode 2
  const Cap = window.Capacitor;
  const native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const legacy = !native && !!window.BarnAndroid;
  const Play = native && Cap.registerPlugin ? Cap.registerPlugin('AppUpdate') : null;
  const AppInfo = native && Cap.registerPlugin ? Cap.registerPlugin('App') : null;
  let current = { version: legacy ? '1.1' : WEB_VERSION, build: legacy ? LEGACY_BUILD : 0 };
  let offer = null, box = null, webReload = false;

  const setting = (id, d) => (typeof Settings !== 'undefined' ? Settings.get(id) : d) ?? d;
  const toast = (m, k) => window.IDE?.toast ? IDE.toast(m, k) : console.log(m);

  async function info() {
    if (!native) return current;
    // ask Capacitor's App plugin, then Barn IDE's own plugin, for the installed version
    for (const get of [() => AppInfo.getInfo(), () => Cap.registerPlugin('BarnFiles').appInfo()]) {
      try { const i = await get(); if (i && +i.build) { current = { version: i.version || current.version, build: +i.build }; break; } } catch {}
    }
    return current;
  }

  /* ---------- the update window ---------- */
  let splash = null, failed = '';      // splash: the start window (splash.js) while it is open
  const closeBox = () => { if (box !== splash) box?.remove(); if (!splash) box = null; };
  /* the start window shows the update itself: text and notes over the picture, button in the bar */
  function onSplash(o) {
    const $s = q => splash.querySelector(q), notes = o.notes && setting('update.showReleaseNotes', true);
    box = splash;
    $s('.upd-title').textContent = o.title || 'Update available'; $s('.upd-text').textContent = o.text; $s('.spl-card').hidden = false;
    $s('.upd-notes').hidden = !notes; if (notes) $s('.upd-notes div').textContent = o.notes;
    $s('.upd-bar').hidden = true; $s('.upd-bar').classList.remove('busy');
    const now = $s('.upd-now'); now.textContent = o.action || 'Update'; now.disabled = false;
    now.onclick = () => install(now, $s('.upd-later'));
  }
  function window_(o) {
    offer = o;
    if (splash) return onSplash(o);
    box?.remove();
    box = document.createElement('div');
    box.className = 'upd-wrap';
    box.innerHTML = `<div class="upd" role="dialog" aria-label="Update Barn IDE">
      <div class="upd-head"><i class="codicon codicon-sync"></i><span class="upd-title">${esc(o.title || 'Update available')}</span></div>
      <p class="upd-text">${esc(o.text)}</p>
      ${o.notes && setting('update.showReleaseNotes', true) ? `<div class="upd-notes"><b>What's new</b><div>${esc(o.notes).replace(/\n/g, '<br>')}</div></div>` : ''}
      <div class="upd-bar" hidden><span></span></div>
      <div class="upd-row"><button class="btn upd-later">Later</button><button class="btn primary upd-now">${esc(o.action || 'Update now')}</button></div>
    </div>`;
    document.body.appendChild(box);
    const now = box.querySelector('.upd-now'), later = box.querySelector('.upd-later');
    later.onclick = () => { closeBox(); badge(true); };
    now.onclick = () => install(now, later);
    badge(false);
  }
  const say = t => { const p = box?.querySelector('.upd-text'); if (p) p.textContent = t; };
  function progress(pct) { const b = box?.querySelector('.upd-bar'); if (!b) return; b.hidden = false; b.firstElementChild.style.width = Math.max(0, Math.min(100, pct)) + '%'; }
  function badge(on) {
    const g = document.querySelector('#activitybar [data-action=settings]');
    if (!g) return;
    let b = g.querySelector('.badge');
    if (on && offer) { if (!b) { b = document.createElement('b'); b.className = 'badge'; g.appendChild(b); } b.textContent = '1'; g.title = 'Update available — Settings'; }
    else if (b) { b.remove(); g.title = 'Settings (Ctrl+,)'; }
  }

  /* ---------- one update file ----------
     The APK is downloaded by the app itself (ApkUpdate plugin) into Downloads as ONE file, BarnIDE-update.apk.
     Each update deletes the last one first, so there are no more "(1)", "(2)", "(3)" copies. */
  const ApkUpdate = native && Cap.registerPlugin ? Cap.registerPlugin('ApkUpdate') : null;
  const UPDATE_FILE = 'BarnIDE-update.apk';
  function fromBrowser(o, later) {          // older way, only if the app's own download can't start
    say('Downloading Barn IDE ' + o.version + ' from GitHub. When it finishes, tap the download to install it — your projects stay.');
    later.disabled = false; later.textContent = 'Close';
    location.href = o.url;
  }
  async function oneFile(o, now, later) {
    if (o.browser) return fromBrowser(o, later);
    if (o.ready) {                          // already downloaded: open Downloads, where the one file sits
      try { await ApkUpdate.openDownloads(); } catch {}
      say(`Tap ${UPDATE_FILE} in Downloads to install Barn IDE ${o.version} — your projects stay.`);
      now.disabled = false; later.disabled = false; later.textContent = 'Close';
      return;
    }
    try { await window.IDE?.cmd?.('file.saveAll'); } catch {}
    if (!ApkUpdate) return fromBrowser(o, later);
    try { await ApkUpdate.download({ url: o.url, fileName: UPDATE_FILE, title: 'Barn IDE ' + o.version }); }
    catch (e) {                             // show why, instead of quietly making another browser copy
      say(`The app could not download the update itself (${e?.message || e?.code || e}). Tap "Download in browser" to get it the old way.`);
      o.browser = true; now.textContent = 'Download in browser'; now.disabled = false; later.disabled = false;
      return;
    }
    say(`Downloading Barn IDE ${o.version}…`); progress(0);
    later.disabled = false; later.textContent = 'Hide';
    later.onclick = () => { closeBox(); badge(false); };
    const t = setInterval(async () => {
      let s;
      try { s = await ApkUpdate.status(); } catch { clearInterval(t); return; }
      if (s.total > 0) progress(100 * s.bytes / s.total);
      if (s.state === 'done') {
        clearInterval(t); progress(100); o.ready = true;
        if (!box) { window_(o); ({ now, later } = { now: box.querySelector('.upd-now'), later: box.querySelector('.upd-later') }); }
        say(`Barn IDE ${o.version} is downloaded as ${UPDATE_FILE} (it replaces the last update file). Tap Install, then tap that file — your projects stay.`);
        now.textContent = 'Install'; now.disabled = false; later.disabled = false; later.textContent = 'Close';
      } else if (s.state === 'failed' || s.state === 'none') {
        clearInterval(t);
        if (!box) return;
        say('The download did not finish. Check the internet connection and try again.');
        now.textContent = 'Try again'; now.disabled = false; later.disabled = false;
      }
    }, 700);
  }

  async function install(now, later) {
    const o = offer;
    if (!o) return;
    now.disabled = later.disabled = true;
    try {
      if (o.source === 'play') {
        if (o.info.immediateUpdateAllowed) {
          closeBox();                    // Google Play shows its own install screen, then restarts Barn IDE
          await window.IDE?.cmd?.('file.saveAll');
          const r = await Play.performImmediateUpdate();
          if (r && r.code !== 0) window_(o);
        } else if (o.info.flexibleUpdateAllowed) {
          say('Downloading the update…'); progress(0);
          await Play.addListener('onFlexibleUpdateStateChange', st => {
            if (st.totalBytesToDownload) progress(100 * st.bytesDownloaded / st.totalBytesToDownload);
            if (st.installStatus === 11) { say('Installing… Barn IDE will restart.'); Play.completeFlexibleUpdate(); }
            if (st.installStatus === 5 || st.installStatus === 6) { say('The update did not finish. Try again later.'); later.disabled = false; }
          });
          await Play.startFlexibleUpdate();
        } else { await Play.openAppStore(); closeBox(); if (splash) now.disabled = false; }
      } else if (o.source === 'github') {
        await oneFile(o, now, later);
      } else if (o.source === 'web') {
        say('Restarting Barn IDE…');
        await window.IDE?.cmd?.('file.saveAll');
        location.reload();
      }
    } catch (e) {
      say('The update could not start: ' + (e.message || e) + '. Try again later.');
      later.disabled = false;
    }
  }

  /* ---------- checks ---------- */
  async function fromGitHub(byHand) {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (r.status === 404) { if (byHand) toast('No Barn IDE release on GitHub yet.'); return false; }
    if (!r.ok) throw new Error('GitHub ' + r.status);
    const rel = await r.json();
    const code = +((/\((\d+)\)/.exec(rel.name || '') || [])[1] || 0);
    const apk = (rel.assets || []).find(a => /\.apk$/i.test(a.name));
    if (!apk || code <= current.build) { if (byHand) toast(`Barn IDE is up to date (${current.version}).`, 'ok'); return false; }
    const version = (/(\d+\.\d+\.\d+)/.exec(rel.name || '') || [])[1] || rel.tag_name;
    window_({ source: 'github', version, url: apk.browser_download_url, notes: (rel.body || '').trim().slice(0, 1200),
      text: `Barn IDE ${version} is ready. You have ${current.version}. Update now?` });
    return true;
  }

  async function check(byHand = false) {
    failed = '';
    if (byHand) toast('Checking for updates…');
    await info();
    try {
      if (native) {
        try {
          const i = await Play.getAppUpdateInfo();
          if (i.currentVersionName) current.version = i.currentVersionName;
          if (i.updateAvailability === 2) {
            window_({ source: 'play', info: i, text: `Barn IDE ${i.availableVersionName || 'build ' + i.availableVersionCode} is ready. You have ${current.version}. Update now?` });
            return true;
          }
          if (byHand) toast(`Barn IDE is up to date (${current.version}).`, 'ok');
          return false;
        } catch {
          return await fromGitHub(byHand);  // not installed from Google Play: use GitHub releases
        }
      }
      if (legacy) return await fromGitHub(byHand);
      /* web version: ask the service worker for a newer copy of the site */
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) { await reg.update(); if (byHand && !webReload) toast(`Barn IDE is up to date (${current.version}).`, 'ok'); }
      else if (byHand) toast('Updates come with the website — reload the page to get the newest version.');
    } catch (e) {
      failed = e.message || 'error';
      if (byHand) toast('Could not check for updates: ' + e.message, 'err');
    }
    return false;
  }

  function init() {
    /* web: a new service worker took over → the files on the website changed */
    if (!native && !legacy && navigator.serviceWorker) {
      const had = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!had || webReload) return;
        webReload = true;
        window_({ source: 'web', text: 'A new version of Barn IDE was downloaded from the website. Restart now to use it?', action: 'Restart now' });
      });
    }
    info();
    if (!splash && !started && setting('update.mode', 'start') === 'start') setTimeout(() => check(false), 3000);
  }

  /* ---------- the start window ---------- */
  let started = false;
  function idle(title, button, busy) {        // nothing to install: say so, and let the button look again
    const $s = q => splash.querySelector(q), now = $s('.upd-now'), bar = $s('.upd-bar');
    $s('.upd-title').textContent = title; $s('.spl-card').hidden = true;
    bar.hidden = !busy; bar.classList.toggle('busy', !!busy); bar.firstElementChild.style.width = '';
    now.textContent = button; now.disabled = !!busy || !(native || legacy); now.onclick = look;
  }
  async function look() {
    idle('Checking for updates…', 'Update', true);
    /* a slow connection must not hold the app up */
    const r = await Promise.race([check(false), new Promise(f => setTimeout(f, 8000, 'slow'))]);
    if (!splash || offer) return;
    if (r === 'slow' || failed) idle('Could not check', 'Check again'); else idle('Up to date', native || legacy ? 'Check again' : 'Update');
  }
  async function start(el) {
    splash = el; started = true;
    await info();
    const v = el.querySelector('.spl-ver'); if (v) v.textContent = versionText();
    if (!splash || offer) return;
    if (setting('update.mode', 'start') === 'start') return look();
    idle('', 'Check for updates');
  }
  /* the start window closes: an update nobody took waits behind the badge on Settings */
  function leave() { splash = box = null; if (offer) badge(true); }

  const versionText = () => current.version + (current.build ? ` (build ${current.build})` : '') + (native ? ' · Android app' : legacy ? ' · Android app' : ' · web');
  return { init, start, leave, check, info, versionText, get pending() { return offer; }, show: () => offer && window_(offer), native, legacy, REPO };
})();
