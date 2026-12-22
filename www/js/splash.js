/* Barn IDE — the start window: a small window over the home screen, like Xuan CAD's.
   It checks for updates (the Update button is updater.js), has a place for the Pro key (coming soon),
   and opens Barn IDE, which gets ready behind it. */
const Splash = (() => {
  const box = document.querySelector('.spl'), page = document.documentElement;
  const Cap = window.Capacitor, Native = Updater.native && Cap.registerPlugin ? Cap.registerPlugin('StartWindow') : null;
  let open = true;
  Native?.ready().catch(() => {});            // a build without the see-through window
  function close() {
    if (!open) return;
    open = false;
    Updater.leave();
    page.classList.remove('splashing', 'floating');
    box.remove();
    Native?.done().catch(() => {});
  }
  /* keys pressed here must not run commands in the editor behind */
  addEventListener('keydown', e => { if (open) e.stopImmediatePropagation(); }, true);
  box.querySelector('.spl-open').addEventListener('click', close);
  Updater.start(box);
  return { close, get open() { return open; } };
})();
