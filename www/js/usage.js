/* Barn IDE — Barn Agent usage.
   Every agent request is logged on this device (time, session, mode, tokens, cost), so the Usage
   window can show hourly and weekly usage, a breakdown by mode and session, and recent activity.
   Optional hourly and weekly limits pause the agent until usage drops back under them.
   Costs are in credits: 1 credit = 1 US cent of AI use. With your own Anthropic key the same
   numbers are estimates of what Anthropic bills you, shown in dollars. */
const Usage = (() => {
  const KEY = 'barn.usage', KEEP = 90 * 864e5, MAX = 6000, HOUR = 36e5, DAY = 864e5;
  const PRICE = { opus: [4, 20], sonnet: [2, 10], haiku: [1, 5] }; // $ per million tokens: input, output
  const G = (id, d) => { try { return (typeof Settings !== 'undefined' ? Settings.get(id) : d) ?? d; } catch { return d; } };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let list = load(), box = null, lowWarned = false;

  function load() { try { const a = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(a) ? a : []; } catch { return []; } }
  function save() {
    const cut = Date.now() - KEEP;
    list = list.filter(e => e.t > cut).slice(-MAX);
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {}
    status();
    if (box) render();
  }

  /* ---------- money ---------- */
  const creditsMode = () => {
    const b = G('barnAgent.billing', 'auto');
    if (b === 'ownKey') return false;
    if (b === 'credits') return true;
    let key = ''; try { key = localStorage.getItem('barn.anthropicKey') || ''; } catch {}
    return !key && typeof Account !== 'undefined' && Account.ready();
  };
  function estimate(model, u) {
    const p = PRICE[/opus/i.test(model) ? 'opus' : /haiku/i.test(model) ? 'haiku' : 'sonnet'];
    const usd = ((u.input_tokens || 0) * p[0] + (u.output_tokens || 0) * p[1]
      + (u.cache_creation_input_tokens || 0) * p[0] * 1.25 + (u.cache_read_input_tokens || 0) * p[0] * 0.1) / 1e6;
    return usd * 100; // cents = credits
  }
  const fmt = c => creditsMode()
    ? `${Math.round(c).toLocaleString()} credit${Math.round(c) === 1 ? '' : 's'}`
    : '$' + (c / 100).toFixed(c > 0 && c < 1 ? 3 : 2);
  const short = c => creditsMode() ? Math.round(c).toLocaleString() : '$' + (c / 100).toFixed(2);
  const tok = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);

  /* ---------- recording ---------- */
  function record({ s, message, credits, paid }) {
    const u = (message && message.usage) || {}, model = (message && message.model) || '';
    list.push({
      t: Date.now(), sid: s.id, title: (s.title || 'New session').slice(0, 60), mode: s.mode === 'ultra' ? 'ultra' : 'normal', model,
      in: u.input_tokens || 0, out: u.output_tokens || 0, cw: u.cache_creation_input_tokens || 0, cr: u.cache_read_input_tokens || 0,
      c: paid === 'credits' ? (credits || 0) : Math.round(estimate(model, u) * 1000) / 1000, paid
    });
    save();
  }

  /* ---------- windows of time ---------- */
  const sum = a => a.reduce((n, e) => n + e.c, 0);
  const since = t => list.filter(e => e.t >= t);
  function weekStart(d = new Date()) {
    const s = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const first = G('barnAgent.usage.weekStartsOn', 'monday') === 'sunday' ? 0 : 1;
    s.setDate(s.getDate() - ((s.getDay() - first + 7) % 7));
    return s.getTime();
  }
  const hourUsed = () => sum(since(Date.now() - HOUR));
  const weekUsed = () => sum(since(weekStart()));
  const limits = () => ({ hour: Math.max(0, +G('barnAgent.usage.hourlyLimit', 0) || 0), week: Math.max(0, +G('barnAgent.usage.weeklyLimit', 0) || 0) });
  const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dayTime = t => new Date(t).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' });

  /* when enough of the last hour's usage has aged out to be back under the limit */
  function hourFree(limit) {
    const w = since(Date.now() - HOUR).sort((a, b) => a.t - b.t);
    let left = sum(w);
    for (const e of w) { left -= e.c; if (left < limit) return e.t + HOUR; }
    return Date.now();
  }
  /* null, or why the agent has to wait */
  function blocked() {
    const L = limits();
    if (L.hour && hourUsed() >= L.hour) return { which: 'hourly', until: hourFree(L.hour), text: `You've reached your hourly usage limit (${fmt(L.hour)}). Barn Agent can continue at ${clock(hourFree(L.hour))}.` };
    if (L.week && weekUsed() >= L.week) { const r = weekStart() + 7 * DAY; return { which: 'weekly', until: r, text: `You've reached your weekly usage limit (${fmt(L.week)}). It resets ${dayTime(r)}.` }; }
    return null;
  }

  /* ---------- status bar button ---------- */
  function status() {
    const b = document.getElementById('sbUsage');
    if (!b) return;
    const L = limits(), cm = creditsMode();
    let txt = 'Usage';
    if (cm && typeof Account !== 'undefined' && Account.balance != null) txt = Account.balance.toLocaleString();
    b.querySelector('span').textContent = txt;
    const near = (L.hour && hourUsed() >= L.hour * .8) || (L.week && weekUsed() >= L.week * .8) || (cm && Account.balance != null && Account.balance <= (+G('barnAgent.usage.lowCreditsWarning', 20) || 0));
    b.classList.toggle('warn', !!near);
    b.title = cm ? `Barn credits left: ${Account.balance ?? '…'} — tap for usage` : 'Barn Agent usage';
    b.querySelector('.codicon').className = 'codicon codicon-' + (cm ? 'zap' : 'graph');
  }

  /* ---------- the Usage window ---------- */
  let range = 'week';
  function bars(vals, labels, title) {
    const max = Math.max(...vals, 0);
    return `<div class="us-chart" role="img" aria-label="${esc(title)}">${vals.map((v, i) => `<div class="us-col" title="${esc(labels[i].full)}: ${esc(fmt(v))}">
      <div class="us-bar${v ? '' : ' zero'}" style="height:${max ? Math.max(3, v / max * 100) : 0}%"></div><span>${esc(labels[i].tick)}</span></div>`).join('')}</div>`;
  }
  function meter(used, limit) {
    if (!limit) return '';
    const p = Math.min(100, used / limit * 100);
    return `<div class="us-meter${p >= 100 ? ' full' : p >= 80 ? ' near' : ''}"><span style="width:${p}%"></span></div>`;
  }
  function hourSection() {
    const now = Date.now(), L = limits(), used = hourUsed();
    const top = new Date(now); top.setMinutes(0, 0, 0);
    const vals = [], labels = [];
    for (let i = 23; i >= 0; i--) {
      const a = top.getTime() - i * HOUR, b = a + HOUR;
      vals.push(sum(list.filter(e => e.t >= a && e.t < b)));
      const h = new Date(a).getHours();
      labels.push({ tick: i % 6 === 0 ? new Date(a).toLocaleTimeString([], { hour: 'numeric' }) : '', full: new Date(a).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + (h === new Date().getHours() && i === 0 ? ' (this hour)' : '') });
    }
    const note = L.hour
      ? (used >= L.hour ? `<b class="us-red">Limit reached</b> · Barn Agent can continue at ${clock(hourFree(L.hour))}` : `${fmt(Math.max(0, L.hour - used))} left this hour · usage frees up as it gets older than an hour`)
      : 'No hourly limit';
    return `<section class="us-sec"><div class="us-row"><h4>Hourly usage</h4><span class="muted">last 60 minutes</span><span class="grow"></span><b>${fmt(used)}</b>${L.hour ? `<span class="muted"> / ${fmt(L.hour)}</span>` : ''}</div>
      ${meter(used, L.hour)}<div class="us-note">${note} · <a data-us="limits">${L.hour ? 'Change' : 'Set a'} limit</a></div>
      ${bars(vals, labels, 'Usage per hour, last 24 hours')}<div class="us-cap">Each bar is one hour of the last 24</div></section>`;
  }
  function weekSection() {
    const L = limits(), ws = weekStart(), used = weekUsed(), reset = ws + 7 * DAY;
    const vals = [], labels = [];
    for (let i = 0; i < 7; i++) {
      const a = ws + i * DAY, d = new Date(a);
      vals.push(sum(list.filter(e => e.t >= a && e.t < a + DAY)));
      labels.push({ tick: d.toLocaleDateString([], { weekday: 'short' }), full: d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }) });
    }
    const last = sum(list.filter(e => e.t >= ws - 7 * DAY && e.t < Date.now() - 7 * DAY));
    const diff = last ? Math.round((used - last) / last * 100) : null;
    const days = Math.ceil((reset - Date.now()) / DAY);
    const note = (L.week ? (used >= L.week ? '<b class="us-red">Limit reached</b> · ' : `${fmt(Math.max(0, L.week - used))} left · `) : 'No weekly limit · ')
      + `Resets ${dayTime(reset)} (${days <= 1 ? 'within a day' : 'in ' + days + ' days'})`;
    return `<section class="us-sec"><div class="us-row"><h4>Weekly usage</h4><span class="muted">this week</span><span class="grow"></span><b>${fmt(used)}</b>${L.week ? `<span class="muted"> / ${fmt(L.week)}</span>` : ''}</div>
      ${meter(used, L.week)}<div class="us-note">${note} · <a data-us="limits">${L.week ? 'Change' : 'Set a'} limit</a></div>
      ${bars(vals, labels, 'Usage per day this week')}<div class="us-cap">${diff == null ? 'No usage at this point last week' : `${diff >= 0 ? '+' : ''}${diff}% compared with this point last week`}</div></section>`;
  }
  function breakdown() {
    const from = range === 'day' ? Date.now() - DAY : range === 'week' ? weekStart() : Date.now() - 30 * DAY;
    const w = since(from), total = sum(w) || 0;
    const modes = ['normal', 'ultra'].map(m => ({ m, c: sum(w.filter(e => e.mode === m)), n: w.filter(e => e.mode === m).length }));
    const by = new Map();
    for (const e of w) { const r = by.get(e.sid) || { title: e.title, c: 0, n: 0 }; r.c += e.c; r.n++; r.title = e.title; by.set(e.sid, r); }
    const top = [...by.values()].sort((a, b) => b.c - a.c).slice(0, 5);
    const tabs = [['day', '24 hours'], ['week', 'This week'], ['month', '30 days']].map(([k, l]) => `<button data-range="${k}" class="${range === k ? 'on' : ''}">${l}</button>`).join('');
    return `<section class="us-sec"><div class="us-row"><h4>Breakdown</h4><span class="grow"></span><div class="us-seg">${tabs}</div></div>
      <div class="us-split"><div><div class="us-lab">By mode</div>${modes.map(x => `<div class="us-line"><span>${x.m === 'ultra' ? 'Ultra' : 'Normal'}</span><span class="muted">${x.n} request${x.n === 1 ? '' : 's'}</span><span class="grow"></span><b>${short(x.c)}</b></div>
        <div class="us-meter thin ${x.m}"><span style="width:${total ? x.c / total * 100 : 0}%"></span></div>`).join('')}</div>
      <div><div class="us-lab">Top sessions</div>${top.length ? top.map(x => `<div class="us-line"><span class="us-ell">${esc(x.title)}</span><span class="grow"></span><span class="muted">${x.n}×</span><b>${short(x.c)}</b></div>`).join('') : '<p class="muted us-empty">No agent requests yet.</p>'}</div></div></section>`;
  }
  function recent() {
    const rows = list.slice(-12).reverse();
    return `<section class="us-sec"><div class="us-row"><h4>Recent activity</h4><span class="grow"></span><a data-us="csv">Export CSV</a></div>
      ${rows.length ? `<div class="us-table"><div class="us-tr us-th"><span>Time</span><span>Session</span><span>Mode</span><span>Tokens in / out</span><span>Cost</span></div>
      ${rows.map(e => `<div class="us-tr"><span>${esc(new Date(e.t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</span><span class="us-ell">${esc(e.title)}</span><span>${e.mode === 'ultra' ? 'Ultra' : 'Normal'}</span><span>${tok(e.in + e.cr + e.cw)} / ${tok(e.out)}</span><span>${esc(short(e.c))}</span></div>`).join('')}</div>`
      : '<p class="muted us-empty">Your Barn Agent requests will show up here.</p>'}</section>`;
  }
  function cards() {
    const cm = creditsMode(), today = new Date(); today.setHours(0, 0, 0, 0);
    const t = since(today.getTime()), m = since(Date.now() - 30 * DAY);
    const first = cm
      ? `<div class="us-card us-bal"><span class="us-lab">Credits left</span><b>${Account.balance ?? '…'}</b><small>1 credit = 1¢ of AI use</small></div>`
      : `<div class="us-card"><span class="us-lab">Paid with</span><b class="us-sm">Your Anthropic key</b><small>Estimated — Anthropic bills you directly</small></div>`;
    return `<div class="us-cards">${first}
      <div class="us-card"><span class="us-lab">Today</span><b>${short(sum(t))}</b><small>${t.length} request${t.length === 1 ? '' : 's'}</small></div>
      <div class="us-card"><span class="us-lab">Last 30 days</span><b>${short(sum(m))}</b><small>about ${short(sum(m) / 30)} a day</small></div></div>`;
  }
  function render() {
    const cm = creditsMode(), low = cm && Account.balance != null && Account.balance <= (+G('barnAgent.usage.lowCreditsWarning', 20) || 0);
    const blk = blocked();
    box.querySelector('.us-sub').textContent = cm ? 'Barn credits · usage on this device' : 'Your own Anthropic key · estimated cost of your Barn Agent use';
    box.querySelector('.us-body').innerHTML = (blk ? `<div class="us-alert"><i class="codicon codicon-warning"></i><span>${esc(blk.text)}</span></div>`
      : low ? `<div class="us-alert"><i class="codicon codicon-warning"></i><span>You're running low on credits. Buy more so Barn Agent doesn't stop in the middle of a task.</span></div>` : '')
      + cards() + hourSection() + weekSection() + breakdown() + recent();
    box.querySelector('[data-us="buy"]').textContent = cm ? 'Buy more usage' : 'Buy Barn credits';
  }
  function csv() {
    const head = 'time,session,mode,model,input_tokens,cache_write_tokens,cache_read_tokens,output_tokens,' + (creditsMode() ? 'credits' : 'estimated_usd') + ',paid_with\n';
    const q = v => `"${String(v).replace(/"/g, '""')}"`;
    const body = list.map(e => [new Date(e.t).toISOString(), q(e.title), e.mode, e.model, e.in, e.cw, e.cr, e.out, creditsMode() ? e.c : (e.c / 100).toFixed(4), e.paid === 'credits' ? 'credits' : 'own key'].join(',')).join('\n');
    const name = 'barn-agent-usage.csv';
    const data = head + body;
    if (window.BarnAndroid?.saveFile) { window.BarnAndroid.saveFile(name, 'text/csv', btoa(unescape(encodeURIComponent(data)))); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'text/csv' })); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function close() { box?.remove(); box = null; document.removeEventListener('keydown', onKey); }
  const onKey = e => { if (e.key === 'Escape') close(); };
  function open() {
    close();
    box = document.createElement('div');
    box.className = 'upd-wrap';
    box.innerHTML = `<div class="upd usage-box" role="dialog" aria-label="Barn Agent usage">
      <div class="us-head"><i class="codicon codicon-graph"></i><div><div class="upd-title">Usage</div><div class="us-sub"></div></div><span class="grow"></span>
        <button class="us-x" data-us="close" title="Close"><i class="codicon codicon-close"></i></button></div>
      <div class="us-body"></div>
      <div class="us-foot"><button class="btn" data-us="limits"><i class="codicon codicon-settings-gear"></i> Usage settings</button><button class="btn" data-us="key">Billing</button><span class="grow"></span>
        <button class="btn primary" data-us="buy">Buy more usage</button></div></div>`;
    document.body.appendChild(box);
    box.addEventListener('click', e => {
      if (e.target === box) return close();
      const r = e.target.closest('[data-range]');
      if (r) { range = r.dataset.range; render(); return; }
      const a = e.target.closest('[data-us]')?.dataset.us;
      if (a === 'close') close();
      else if (a === 'buy') { close(); if (typeof Credits !== 'undefined') Credits.open(); }
      else if (a === 'limits') { close(); window.IDE?.openSettings('@id:barnagent.usage'); }
      else if (a === 'key') { close(); window.IDE?.openSettings('@id:barnagent.billing anthropic'); }
      else if (a === 'csv') csv();
    });
    document.addEventListener('keydown', onKey);
    render();
    if (creditsMode()) Account.refresh?.().then(() => box && render()).catch(() => {});
  }

  function init() {
    status();
    if (typeof Account !== 'undefined' && Account.onBalance) Account.onBalance(b => {
      status();
      if (box) render();
      const w = +G('barnAgent.usage.lowCreditsWarning', 20) || 0;
      if (b != null && w && b <= w && !lowWarned && creditsMode()) { lowWarned = true; window.IDE?.toast?.(`Only ${b} Barn credit${b === 1 ? '' : 's'} left. Tap Usage in the status bar to buy more.`, 'err', 6000); }
      if (b != null && b > w) lowWarned = false;
    });
    if (typeof Settings !== 'undefined' && Settings.on) Settings.on(() => { status(); if (box) render(); });
    setInterval(status, 60000);
  }

  return { record, blocked, open, close, init, status, get entries() { return list.slice(); } };
})();
