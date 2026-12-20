/* Barn IDE — Barn account and Barn Agent credits.
   Account: a Firebase sign-in made automatically for this copy of Barn IDE (no email needed). Credits are kept
   on the Barn server under that account, so they can't be edited on the device.
   Shop: credit packs bought on Google Play through RevenueCat (Android app only). */
const Account = (() => {
  const cfg = () => window.BARN_CONFIG || {};
  const ready = () => !!(cfg().firebaseApiKey && cfg().projectId);
  const base = () => cfg().functionsUrl || `https://us-central1-${cfg().projectId}.cloudfunctions.net`;
  const KEY = 'barn.account';
  let a = null;
  try { a = JSON.parse(localStorage.getItem(KEY)); } catch {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch {} };
  let balance = null, pending = null;
  const listeners = [];

  async function token() {
    if (!ready()) throw new Error('Barn credits aren\'t set up in this version yet.');
    if (a && a.idToken && a.exp > Date.now() + 60000) return a.idToken;
    if (pending) return pending;
    pending = (async () => {
      const key = encodeURIComponent(cfg().firebaseApiKey);
      if (a && a.refreshToken) {
        const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${key}`, {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(a.refreshToken)
        });
        if (!r.ok) throw new Error('Could not sign in to your Barn account (' + r.status + '). Check your internet and try again.');
        const j = await r.json();
        a = { uid: j.user_id, idToken: j.id_token, refreshToken: j.refresh_token, exp: Date.now() + (+j.expires_in || 3600) * 1000 };
      } else {
        const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${key}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true })
        });
        if (!r.ok) throw new Error('Could not make your Barn account (' + r.status + ').');
        const j = await r.json();
        a = { uid: j.localId, idToken: j.idToken, refreshToken: j.refreshToken, exp: Date.now() + (+j.expiresIn || 3600) * 1000 };
      }
      save();
      return a.idToken;
    })();
    try { return await pending; } finally { pending = null; }
  }

  async function api(name, { body, signal } = {}) {
    const t = await token();
    const r = await fetch(base() + '/' + name, {
      method: body ? 'POST' : 'GET', signal,
      headers: { Authorization: 'Bearer ' + t, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const j = await r.json().catch(() => ({}));
    if (j && j.balance != null) setBalance(j.balance);
    if (!r.ok) { const e = new Error(j.error || 'Barn server ' + r.status); e.status = r.status; throw e; }
    return j;
  }
  function setBalance(b) { balance = b; listeners.forEach(f => { try { f(b); } catch {} }); }

  return {
    ready, token,
    refresh: () => api('credits'),
    agent: (payload, signal) => api('agent', { body: payload, signal }),
    report: (reason, text) => api('report', { body: { reason, text } }),
    uid: () => a && a.uid,
    get balance() { return balance; },
    onBalance: f => listeners.push(f)
  };
})();

const Shop = (() => {
  const Cap = window.Capacitor;
  const native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  const P = native && Cap.registerPlugin ? Cap.registerPlugin('Purchases') : null;
  let configured = false;
  const can = () => !!(P && (window.BARN_CONFIG || {}).revenuecatKey && Account.ready());
  async function setup() {
    if (configured) return;
    await Account.token();
    await P.configure({ apiKey: window.BARN_CONFIG.revenuecatKey, appUserID: Account.uid() });
    configured = true;
  }
  async function packs() {
    await setup();
    const o = await P.getOfferings();
    return ((o && o.current && o.current.availablePackages) || []).slice()
      .sort((x, y) => creditsOf(x) - creditsOf(y));
  }
  const creditsOf = pkg => +((/(\d+)$/.exec((pkg.product && pkg.product.identifier) || '') || [])[1] || 0);
  async function buy(pkg) { await setup(); return P.purchasePackage({ aPackage: pkg }); }
  return { native, can, packs, buy, creditsOf };
})();

/* The Buy Credits window */
const Credits = (() => {
  let box = null;
  const close = () => { box?.remove(); box = null; };
  function shell(inner) {
    close();
    box = document.createElement('div');
    box.className = 'upd-wrap';
    box.innerHTML = `<div class="upd credits-box" role="dialog" aria-label="Barn Agent credits">
      <div class="upd-head"><i class="codicon codicon-zap"></i><span class="upd-title">Barn Agent credits</span></div>
      <div class="cr-body">${inner}</div>
      <div class="upd-row"><button class="btn cr-close">Close</button></div></div>`;
    document.body.appendChild(box);
    box.querySelector('.cr-close').onclick = close;
    box.addEventListener('click', e => { if (e.target === box) close(); });
    return box.querySelector('.cr-body');
  }
  const balanceLine = () => `<p class="upd-text">You have <b class="cr-bal">${Account.balance ?? '…'}</b> credit${Account.balance === 1 ? '' : 's'}. Credits let you use Barn Agent without your own Anthropic key. A small request uses a few credits; Ultra mode uses about twice as many.</p>`;
  const note = '<p class="cr-note">Credits belong to this copy of Barn IDE. Uninstalling the app or clearing its data loses them.</p>';

  async function open() {
    if (!Account.ready()) { shell('<p class="upd-text">Credits aren\'t set up in this version of Barn IDE yet. You can still use Barn Agent with your own Anthropic API key in Settings.</p>'); return; }
    const body = shell(balanceLine() + '<p class="muted">Loading…</p>');
    Account.refresh().then(() => { const b = box?.querySelector('.cr-bal'); if (b) b.textContent = Account.balance; }).catch(() => {});
    if (!Shop.native) { body.innerHTML = balanceLine() + '<p class="upd-text">Credit packs are sold in the Barn IDE app on Google Play.</p>'; return; }
    if (!Shop.can()) { body.innerHTML = balanceLine() + '<p class="upd-text">Buying credits isn\'t switched on in this version yet.</p>'; return; }
    try {
      const packs = await Shop.packs();
      if (!packs.length) { body.innerHTML = balanceLine() + '<p class="upd-text">No credit packs are available right now. Try again later.</p>'; return; }
      body.innerHTML = balanceLine() + `<div class="cr-packs">${packs.map((p, i) => `<button class="cr-pack" data-i="${i}"><b>${Shop.creditsOf(p).toLocaleString()} credits</b><span>${esc(p.product.priceString || '')}</span></button>`).join('')}</div>` + note;
      body.querySelectorAll('.cr-pack').forEach(btn => btn.onclick = () => purchase(packs[+btn.dataset.i], body));
    } catch (e) { body.innerHTML = balanceLine() + `<p class="upd-text">Couldn't load credit packs: ${esc(e.message || e)}</p>`; }
  }

  async function purchase(pkg, body) {
    const before = Account.balance || 0;
    body.querySelectorAll('.cr-pack').forEach(b => b.disabled = true);
    try { await Shop.buy(pkg); }
    catch (e) {
      body.querySelectorAll('.cr-pack').forEach(b => b.disabled = false);
      if (/cancel/i.test((e && (e.message || e.code)) || '') || e?.userCancelled) return;
      IDE.toast('The purchase didn\'t go through: ' + (e.message || e), 'err', 6000);
      return;
    }
    body.innerHTML = '<p class="upd-text">Payment done. Adding your credits…</p><div class="upd-bar"><span style="width:40%"></span></div>';
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 2000));
      try { await Account.refresh(); } catch {}
      if ((Account.balance || 0) > before) {
        body.innerHTML = `<p class="upd-text">Done — you now have <b>${Account.balance}</b> credits.</p>`;
        IDE.toast(`Added ${Account.balance - before} credits`, 'ok');
        return;
      }
    }
    body.innerHTML = '<p class="upd-text">Your payment went through, but the credits are taking longer than usual. They\'ll appear in a few minutes — you don\'t need to buy again.</p>';
  }
  return { open, close };
})();
