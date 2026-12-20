/* Barn IDE — agent panel. Split session panes that talk to Claude through the
   Anthropic API with your own key, and edit project files with tools. */
const Agent = (() => {
  const KEY = 'barn.sessions', PANES = 'barn.panes';
  let sessions = [], panes = [], running = new Map(); // sid -> AbortController
  const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { console.warn('Session save failed', e); } } };
  const save = () => { ls.set(KEY, sessions.slice(-60)); ls.set(PANES, panes); };
  const SETMAP = { 'barn.modelNormal': 'barnAgent.normalModel', 'barn.modelUltra': 'barnAgent.ultraModel', 'barn.defaultMode': 'barnAgent.defaultMode', 'barn.anthropicKey': 'anthropic.apiKey' };
  const setting = (k, d) => { if (SETMAP[k] && typeof Settings !== 'undefined') return Settings.get(SETMAP[k]) || d; try { return localStorage.getItem(k) || d; } catch { return d; } };

  const TOOLS = [
    { name: 'list_files', description: 'List file paths in the open project. Optionally only under a folder.', input_schema: { type: 'object', properties: { dir: { type: 'string', description: 'Folder path, e.g. "js". Empty for all.' } } } },
    { name: 'read_file', description: 'Read a text file. Returns its contents with line numbers.', input_schema: { type: 'object', properties: { path: { type: 'string' }, start_line: { type: 'integer' }, end_line: { type: 'integer' } }, required: ['path'] } },
    { name: 'write_file', description: 'Create a file or replace its whole contents.', input_schema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
    { name: 'edit_file', description: 'Replace one exact, unique piece of text in a file. Include enough surrounding lines to make old_text unique. Use empty new_text to delete.', input_schema: { type: 'object', properties: { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' } }, required: ['path', 'old_text', 'new_text'] } },
    { name: 'delete_file', description: 'Delete a file or folder.', input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
    { name: 'search_files', description: 'Search all text files for a string (case-insensitive) or a regular expression. Returns path:line: text.', input_schema: { type: 'object', properties: { query: { type: 'string' }, regex: { type: 'boolean' } }, required: ['query'] } },
    { name: 'open_preview', description: 'Show an HTML file in the live preview pane for the user and reload it.', input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
    { name: 'read_console', description: 'Read the latest console messages and errors from the live preview page.', input_schema: { type: 'object', properties: {} } }
  ];

  function system() {
    const paths = IDE.paths();
    const inc = typeof Settings === 'undefined' || Settings.get('barnAgent.includeOpenFile');
    const act = inc ? IDE.activePath() : '';
    const sel = inc ? IDE.selectionText() : '';
    return `You are Barn Agent, the coding agent inside Barn IDE, a code editor running in the browser on the user's Android tablet.
You work on the open project "${IDE.project?.name}" using your tools. Files are stored on the device; the user previews HTML in a live preview pane and pushes to GitHub from Source Control.
Read files before editing them. Prefer edit_file for small changes and write_file for new files. Keep changes focused on what was asked.
When you finish, reply in 1-4 short sentences saying what changed and where. Use markdown sparingly.
Project files (${paths.length}${paths.length > 400 ? ', first 400 shown' : ''}):
${paths.slice(0, 400).join('\n')}
${act ? `\nThe file open in the editor: ${act}` : ''}${sel ? `\nThe user's selected text in it:\n${sel.slice(0, 4000)}` : ''}`;
  }

  /* ---------- line diff for the +/- counters ---------- */
  function lineDiff(a, b) {
    const A = (a || '').split('\n'), B = (b || '').split('\n');
    if (a == null || a === '') return { add: b ? B.length : 0, del: 0 };
    let s = 0; while (s < A.length && s < B.length && A[s] === B[s]) s++;
    let e = 0; while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
    const x = A.slice(s, A.length - e), y = B.slice(s, B.length - e);
    if (x.length * y.length > 2e6) return { add: y.length, del: x.length };
    const m = x.length, n = y.length, dp = new Uint32Array((m + 1) * (n + 1));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--)
      dp[i * (n + 1) + j] = x[i] === y[j] ? dp[(i + 1) * (n + 1) + j + 1] + 1 : Math.max(dp[(i + 1) * (n + 1) + j], dp[i * (n + 1) + j + 1]);
    const lcs = dp[0];
    return { add: n - lcs, del: m - lcs };
  }

  /* ---------- tools ---------- */
  async function runTool(name, inp, turn) {
    const step = { name, path: inp.path || inp.dir || '', add: 0, del: 0 };
    let result;
    const norm = p => String(p || '').replace(/^\.?\//, '');
    try {
      if (name === 'list_files') {
        const d = norm(inp.dir);
        const ps = IDE.paths().filter(p => !d || p.startsWith(d + '/'));
        result = ps.join('\n') || '(no files)';
        step.label = 'Listed files' + (d ? ' in ' + d : '');
      } else if (name === 'read_file') {
        const p = norm(inp.path), r = IDE.files.get(p);
        if (!r) throw new Error('File not found: ' + p);
        if (r.binary) result = `(binary file, ${r.size || 0} bytes)`;
        else {
          const lines = (r.text || '').split('\n');
          const s = Math.max(1, inp.start_line || 1), e = Math.min(lines.length, inp.end_line || lines.length);
          result = lines.slice(s - 1, e).map((l, i) => `${s + i}\t${l}`).join('\n');
          if (result.length > 120000) result = result.slice(0, 120000) + '\n…(truncated — read a smaller line range)';
        }
        step.label = 'Read ' + p;
      } else if (name === 'write_file') {
        const p = norm(inp.path), r = IDE.files.get(p);
        const before = r ? r.text : null;
        if (r) IDE.setText(p, inp.content); else IDE.createFile(p, inp.content, { open: false });
        Object.assign(step, lineDiff(before, inp.content));
        step.label = (r ? 'Edited ' : 'Created ') + p;
        result = 'OK — ' + (r ? 'updated ' : 'created ') + p;
      } else if (name === 'edit_file') {
        const p = norm(inp.path), r = IDE.files.get(p);
        if (!r || r.binary) throw new Error('Text file not found: ' + p);
        const t = r.text || '', n = t.split(inp.old_text).length - 1;
        if (!inp.old_text || n === 0) throw new Error('old_text not found in ' + p + '. Read the file again and copy the text exactly.');
        if (n > 1) throw new Error(`old_text appears ${n} times in ${p}. Add more surrounding lines so it is unique.`);
        const next = t.replace(inp.old_text, () => inp.new_text);
        IDE.setText(p, next);
        Object.assign(step, lineDiff(inp.old_text, inp.new_text));
        step.label = 'Edited ' + p;
        result = 'OK — edited ' + p;
      } else if (name === 'delete_file') {
        const p = norm(inp.path);
        const r = IDE.files.get(p);
        if (r && !r.binary) step.del = (r.text || '').split('\n').length;
        await IDE.deletePath(p, true);
        step.label = 'Deleted ' + p;
        result = 'OK — deleted ' + p;
      } else if (name === 'search_files') {
        const out = [];
        let re;
        try { re = inp.regex ? new RegExp(inp.query, 'i') : null; } catch (e) { throw new Error('Bad regex: ' + e.message); }
        const q = inp.query.toLowerCase();
        for (const [p, r] of IDE.files) {
          if (r.binary) continue;
          (r.text || '').split('\n').forEach((l, i) => { if (out.length < 150 && (re ? re.test(l) : l.toLowerCase().includes(q))) out.push(`${p}:${i + 1}: ${l.trim().slice(0, 200)}`); });
        }
        result = out.join('\n') || 'No matches.';
        step.label = 'Searched for "' + inp.query + '"';
      } else if (name === 'open_preview') {
        const p = norm(inp.path);
        await IDE.openPreview(p);
        result = 'Preview opened for ' + p + '. Use read_console after a moment to see errors.';
        step.label = 'Opened preview of ' + p;
      } else if (name === 'read_console') {
        await new Promise(r => setTimeout(r, 800));
        result = IDE.consoleLog().slice(-60).join('\n') || '(console is empty)';
        step.label = 'Read the preview console';
      } else throw new Error('Unknown tool ' + name);
    } catch (e) {
      step.label = (step.label || name) + ' — failed';
      step.err = true;
      result = 'Error: ' + e.message;
      turn.steps.push(step);
      return { result, isError: true };
    }
    turn.steps.push(step);
    turn.add += step.add; turn.del += step.del;
    return { result };
  }

  /* ---------- API ---------- */
  /* Who pays: your own Anthropic key, or Barn credits (Settings › Barn Agent › Billing) */
  function useCredits() {
    const billing = typeof Settings !== 'undefined' ? Settings.get('barnAgent.billing') : 'auto';
    if (billing === 'ownKey') return false;
    if (billing === 'credits') return true;
    return !setting('barn.anthropicKey', '') && typeof Account !== 'undefined' && Account.ready();
  }

  async function call(s, signal, turn) {
    if (useCredits()) {
      if (!Account.ready()) throw Object.assign(new Error('Barn credits aren\'t set up in this version yet. Add your own Anthropic API key in Settings instead.'), { needsKey: true });
      try {
        const r = await Account.agent({ mode: s.mode === 'ultra' ? 'ultra' : 'normal', system: system(), tools: TOOLS, messages: s.api }, signal);
        if (turn) turn.credits = (turn.credits || 0) + (r.creditsUsed || 0);
        if (typeof Usage !== 'undefined') Usage.record({ s, message: r.message, credits: r.creditsUsed, paid: 'credits' });
        return r.message;
      } catch (e) {
        if (e.status === 402) throw Object.assign(new Error('You\'re out of Barn credits.'), { needsCredits: true });
        throw e;
      }
    }
    const key = setting('barn.anthropicKey', '');
    if (!key) throw Object.assign(new Error('Add your Anthropic API key in Settings → AI agent to start.'), { needsKey: true });
    const ultra = s.mode === 'ultra';
    const model = ultra ? setting('barn.modelUltra', 'claude-opus-5-5') : setting('barn.modelNormal', 'claude-sonnet-5-5');
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model, max_tokens: ultra ? 32000 : 12000, system: system(), tools: TOOLS, messages: s.api })
    });
    if (!r.ok) {
      let m = 'Anthropic API ' + r.status;
      try { const j = await r.json(); m += ': ' + (j.error?.message || JSON.stringify(j)); } catch {}
      throw new Error(m);
    }
    const j = await r.json();
    if (typeof Usage !== 'undefined') Usage.record({ s, message: j, paid: 'key' });
    return j;
  }

  async function send(sid, text) {
    const s = sessions.find(x => x.id === sid);
    if (!s || running.has(sid) || !text.trim()) return;
    if (!s.turns.length) s.title = text.trim().split('\n')[0].slice(0, 48);
    const turn = { user: text, steps: [], notes: [], final: '', add: 0, del: 0, start: Date.now(), secs: 0 };
    s.turns.push(turn);
    s.api.push({ role: 'user', content: text });
    const ac = new AbortController();
    running.set(sid, ac);
    renderAll();
    try {
      const maxSteps = typeof Settings !== 'undefined' ? +Settings.get('barnAgent.maxSteps') || 40 : 40;
      for (let i = 0; i < maxSteps; i++) {
        const blk = typeof Usage !== 'undefined' && Usage.blocked();
        if (blk) throw Object.assign(new Error(blk.text), { limit: true });
        const res = await call(s, ac.signal, turn);
        s.api.push({ role: 'assistant', content: res.content });
        const texts = res.content.filter(b => b.type === 'text').map(b => b.text).filter(Boolean);
        const uses = res.content.filter(b => b.type === 'tool_use');
        if (!uses.length) { turn.final = texts.join('\n\n'); if (res.stop_reason === 'max_tokens') turn.final += '\n\n_(Stopped at the length limit — say "continue".)_'; break; }
        if (texts.length) turn.notes.push(...texts);
        const results = [];
        for (const u of uses) {
          const r = await runTool(u.name, u.input || {}, turn);
          results.push({ type: 'tool_result', tool_use_id: u.id, content: r.result, ...(r.isError ? { is_error: true } : {}) });
          renderSession(sid);
        }
        s.api.push({ role: 'user', content: results });
        turn.secs = Math.round((Date.now() - turn.start) / 1000);
        renderSession(sid);
      }
    } catch (e) {
      if (e.name === 'AbortError') { turn.error = 'Stopped.'; trimDangling(s); }
      else { turn.error = e.message; turn.needsKey = !!e.needsKey; turn.needsCredits = !!e.needsCredits; turn.limit = !!e.limit; trimDangling(s); }
    } finally {
      turn.secs = Math.round((Date.now() - turn.start) / 1000);
      running.delete(sid);
      s.updated = Date.now();
      save();
      renderAll();
    }
  }

  /* Keep the message list valid after an error: drop an unanswered tool call */
  function trimDangling(s) {
    const last = s.api[s.api.length - 1];
    if (last?.role === 'assistant' && Array.isArray(last.content) && last.content.some(b => b.type === 'tool_use')) s.api.pop();
    if (s.api[s.api.length - 1]?.role === 'user' && typeof s.api[s.api.length - 1].content === 'string') {
      // the user turn failed outright: keep it so "Resume" can retry
    }
  }
  function resume(sid) {
    const s = sessions.find(x => x.id === sid);
    if (!s || running.has(sid)) return;
    const last = s.api[s.api.length - 1];
    if (last?.role === 'user' && typeof last.content === 'string') { s.api.pop(); const t = s.turns.pop(); send(sid, t.user); }
    else send(sid, 'Continue from where you left off.');
  }

  /* ---------- markdown (small and safe) ---------- */
  function md(src) {
    const parts = String(src || '').split(/```(\w*)\n?([\s\S]*?)```/g);
    let html = '';
    for (let i = 0; i < parts.length; i += 3) {
      html += inline(parts[i]);
      if (i + 2 < parts.length) html += `<pre><code>${esc(parts[i + 2])}</code></pre>`;
    }
    return html;
  }
  function inline(t) {
    const blocks = t.trim().split(/\n{2,}/);
    return blocks.filter(Boolean).map(b => {
      const lines = b.split('\n');
      if (lines.every(l => /^\s*[-*] /.test(l))) return '<ul>' + lines.map(l => `<li>${span(l.replace(/^\s*[-*] /, ''))}</li>`).join('') + '</ul>';
      if (lines.every(l => /^\s*\d+[.)] /.test(l))) return '<ol>' + lines.map(l => `<li>${span(l.replace(/^\s*\d+[.)] /, ''))}</li>`).join('') + '</ol>';
      if (/^#{1,4} /.test(b)) return `<p><b>${span(b.replace(/^#+ /, ''))}</b></p>`;
      return `<p>${lines.map(span).join('<br>')}</p>`;
    }).join('');
  }
  const span = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|\W)_([^_]+)_(?=\W|$)/g, '$1<i>$2</i>');

  /* ---------- rendering ---------- */
  function newSession(paneIndex) {
    const s = { id: uid(), pid: IDE.project?.id, title: 'New session', mode: setting('barn.defaultMode', 'normal'), api: [], turns: [], created: Date.now(), updated: Date.now() };
    sessions.push(s);
    if (paneIndex == null) { if (!panes.length) panes.push(s.id); else panes[panes.length - 1] = s.id; }
    else panes[paneIndex] = s.id;
    save(); renderAll();
    setTimeout(() => $(`.apane[data-sid="${s.id}"] textarea`)?.focus(), 30);
    return s;
  }
  function split() {
    if (panes.length >= 2) return newSession(1);
    const s = { id: uid(), pid: IDE.project?.id, title: 'New session', mode: 'normal', api: [], turns: [], created: Date.now(), updated: Date.now() };
    sessions.push(s); panes.push(s.id); save(); renderAll();
  }
  function closePane(i) { panes.splice(i, 1); save(); renderAll(); }
  function openSession(sid) {
    if (!panes.includes(sid)) { if (!panes.length) panes.push(sid); else panes[panes.length - 1] = sid; }
    save(); renderAll(); IDE.showAgent(true);
  }
  function remove(sid) {
    sessions = sessions.filter(s => s.id !== sid);
    panes = panes.filter(p => p !== sid);
    save(); renderAll();
  }

  function turnHTML(t, live, k) {
    let h = `<div class="msg-user">${esc(t.user)}</div>`;
    if (t.steps.length || t.notes.length) {
      const stat = `${t.add || t.del ? ` <span class="add">+${t.add}</span> <span class="del">−${t.del}</span>` : ''}${t.credits ? ` <span class="cr-used">· ${t.credits} credit${t.credits === 1 ? '' : 's'}</span>` : ''}`;
      h += `<details class="worked"${live ? ' open' : ''}><summary>${live ? 'Working' : 'Worked'} for ${fmtSecs(live ? Math.round((Date.now() - t.start) / 1000) : t.secs)}${stat}</summary>
        ${t.notes.map(n => `<div class="msg-agent" style="font-size:13px;color:var(--ink2);padding-left:18px">${md(n)}</div>`).join('')}
        ${t.steps.map(s => `<div class="step" data-open="${esc(s.path)}"><i class="codicon codicon-${s.err ? 'error' : stepIcon(s.name)}"></i>${esc(s.label)}${s.add || s.del ? ` <span class="add">+${s.add}</span> <span class="del">−${s.del}</span>` : ''}</div>`).join('')}
      </details>`;
    }
    if (t.final) h += `<div class="msg-agent">${md(t.final)}</div><div class="msg-tools">${!live && t.credits && !(t.steps.length || t.notes.length) ? `<span class="cr-used">${t.credits} credit${t.credits === 1 ? '' : 's'}</span>` : ''}<button class="linkbtn" data-act="report" data-k="${k}" title="Report this reply">Report</button></div>`;
    if (live) h += `<div class="status-line busy">Barn is working…</div>`;
    if (t.error && t.limit) h += `<div class="status-line err">${esc(t.error)}</div><div class="card-resume"><span>You can raise or turn off the limit in Usage settings.</span><span style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn primary" data-act="usage">View usage</button><button class="btn" data-act="limits">Change limits</button></span></div>`;
    else if (t.error && t.needsCredits) h += `<div class="status-line err">${esc(t.error)}</div><div class="card-resume"><span>Buy credits to keep going, or use your own Anthropic key.</span><span style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn primary" data-act="buy">Buy credits</button><button class="btn" data-act="settings">Use my own key</button></span></div>`;
    else if (t.error) h += t.needsKey
      ? `<div class="status-line err">${esc(t.error)}</div><div class="card-resume"><button class="btn primary" data-act="settings">Open Settings</button></div>`
      : `<div class="status-line err">${esc(t.error)}</div><div class="card-resume"><span>Continue from where you left off?</span><button class="btn" data-act="resume">Resume session</button></div>`;
    return h;
  }
  const stepIcon = n => ({ list_files: 'list-tree', read_file: 'eye', write_file: 'new-file', edit_file: 'edit', delete_file: 'trash', search_files: 'search', open_preview: 'broadcast', read_console: 'terminal' }[n] || 'tools');
  const fmtSecs = s => s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's';

  function paneHTML(s, i) {
    const busy = running.has(s.id);
    const empty = !s.turns.length;
    return `<div class="apane" data-sid="${s.id}" data-i="${i}">
      <div class="ap-head">
        <div class="ap-title"><i class="dot ${busy ? 'busy' : ''}"></i><span title="${esc(s.title)}">${esc(s.title)}</span></div>
        <button data-act="new" title="New session"><i class="codicon codicon-add"></i></button>
        <button data-act="history" title="Session history"><i class="codicon codicon-history"></i></button>
        <button data-act="split" title="Split session pane"><i class="codicon codicon-split-horizontal"></i></button>
        <button data-act="close" title="Close pane"><i class="codicon codicon-close"></i></button>
      </div>
      <div class="ap-log">${empty ? `<div class="ap-empty"><img src="icons/barn.svg" alt=""><h3>Barn Agent</h3>
          <p>Ask for a change and the agent edits your project files, then shows you what it did.</p>
          <div class="chips">${['Explain this file', 'Fix the errors in the console', 'Make the page mobile-friendly', 'Add a dark mode toggle'].map(c => `<button data-chip="${esc(c)}">${esc(c)}</button>`).join('')}</div></div>`
        : s.turns.map((t, k) => turnHTML(t, busy && k === s.turns.length - 1, k)).join('') + (busy ? '' : `<div class="status-line">Barn is awaiting instructions</div>`)}
      </div>
      <div class="ap-input">
        <textarea rows="2" placeholder="Ask Barn to build, fix or explain…  (Enter to send)"></textarea>
        <div class="ap-row">
          <button class="i" data-act="attach" title="Mention the open file"><i class="codicon codicon-mention"></i></button>
          <button class="i" data-act="clearctx" title="Start this session over"><i class="codicon codicon-discard"></i></button>
          <span class="grow"></span>
          ${useCredits() ? `<button class="i credits" data-act="buy" title="Barn credits — tap to buy more"><i class="codicon codicon-zap"></i><span class="cr-chip">${Account.balance ?? '…'}</span></button>` : ''}
          <select data-act="mode" title="Mode"><option value="normal"${s.mode !== 'ultra' ? ' selected' : ''}>Normal</option><option value="ultra"${s.mode === 'ultra' ? ' selected' : ''}>Ultra</option></select>
          <button class="send ${busy ? 'go' : ''}" data-act="${busy ? 'stop' : 'send'}" title="${busy ? 'Stop' : 'Send'}"><i class="codicon codicon-${busy ? 'debug-stop' : 'arrow-up'}"></i></button>
        </div>
      </div>
    </div>`;
  }

  function renderAll() {
    const area = $('#agentArea');
    panes = panes.filter(id => sessions.some(s => s.id === id));
    if (!panes.length) {
      const mine = sessions.filter(s => s.pid === IDE.project?.id).sort((a, b) => b.updated - a.updated)[0];
      if (mine) panes.push(mine.id);
      else { const s = { id: uid(), pid: IDE.project?.id, title: 'New session', mode: 'normal', api: [], turns: [], created: Date.now(), updated: Date.now() }; sessions.push(s); panes.push(s.id); }
    }
    const drafts = {};
    $$('.apane', area).forEach(p => drafts[p.dataset.sid] = $('textarea', p).value);
    area.innerHTML = panes.map((id, i) => paneHTML(sessions.find(s => s.id === id), i)).join('');
    $$('.apane', area).forEach(p => { const t = $('textarea', p); t.value = drafts[p.dataset.sid] || ''; const log = $('.ap-log', p); log.scrollTop = log.scrollHeight; });
    renderList();
    const anyBusy = running.size > 0;
    $('#sbAgent').innerHTML = `<i class="codicon codicon-${anyBusy ? 'loading codicon-modifier-spin' : 'sparkle'}"></i>`;
  }
  function renderSession(sid) {
    const p = $(`.apane[data-sid="${sid}"]`);
    if (!p) return;
    const s = sessions.find(x => x.id === sid), busy = running.has(sid);
    const log = $('.ap-log', p);
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    log.innerHTML = s.turns.map((t, k) => turnHTML(t, busy && k === s.turns.length - 1, k)).join('');
    if (atBottom) log.scrollTop = log.scrollHeight;
  }
  function renderList() {
    const list = $('#sessionList');
    if (!list) return;
    const mine = sessions.slice().sort((a, b) => b.updated - a.updated);
    list.innerHTML = mine.map(s => `<div class="row${panes.includes(s.id) ? ' sel' : ''}" data-sid="${s.id}" style="padding-left:14px">
      <i class="codicon codicon-${running.has(s.id) ? 'loading codicon-modifier-spin' : 'comment-discussion'}"></i>
      <span class="nm">${esc(s.title)}</span><span class="muted" style="font-size:11px">${s.pid === IDE.project?.id ? '' : 'other project'}</span>
      <span class="ra"><button data-del="${s.id}" title="Delete session"><i class="codicon codicon-trash"></i></button></span></div>`).join('')
      || '<p class="muted" style="padding:0 18px">No sessions yet.</p>';
  }

  function historyMenu(btn, i) {
    const items = sessions.slice().sort((a, b) => b.updated - a.updated).slice(0, 25)
      .map(s => ({ label: s.title, run: () => { panes[i] = s.id; save(); renderAll(); } }));
    IDE.menu(btn, items.length ? items : [{ label: 'No sessions', disabled: true }]);
  }

  async function reportTurn(s, k) {
    const t = s.turns[k];
    if (!t) return;
    const r = await IDE.dialog({ title: 'Report this reply', text: 'Tell us what was wrong with it (harmful, offensive, or something else). The reply is sent with your note.',
      fields: [{ id: 'why', type: 'area', label: 'What was wrong?', rows: 3 }],
      buttons: [{ label: 'Cancel', value: 'no' }, { label: 'Send report', value: 'ok', primary: true }] });
    if (!r || r.btn !== 'ok') return;
    if (typeof Account === 'undefined' || !Account.ready()) return IDE.toast('Reports can\'t be sent from this version yet.', 'err');
    try { await Account.report(r.v.why, (t.final || '').slice(0, 4000)); IDE.toast('Thanks — your report was sent.', 'ok'); }
    catch (e) { IDE.toast('Couldn\'t send the report: ' + e.message, 'err'); }
  }

  function bind() {
    if (typeof Account !== 'undefined') Account.onBalance(b => $$('.cr-chip').forEach(el => el.textContent = b));
    const area = $('#agentArea');
    area.addEventListener('click', e => {
      const pane = e.target.closest('.apane');
      if (!pane) return;
      const sid = pane.dataset.sid, i = +pane.dataset.i, s = sessions.find(x => x.id === sid);
      const chip = e.target.closest('[data-chip]');
      if (chip) return send(sid, chip.dataset.chip);
      const st = e.target.closest('.step[data-open]');
      if (st && st.dataset.open && IDE.files.has(st.dataset.open)) return IDE.openFile(st.dataset.open);
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const act = b.dataset.act, ta = $('textarea', pane);
      if (act === 'send') { const v = ta.value; ta.value = ''; send(sid, v); }
      else if (act === 'stop') running.get(sid)?.abort();
      else if (act === 'new') newSession(i);
      else if (act === 'split') split();
      else if (act === 'close') panes.length > 1 ? closePane(i) : IDE.showAgent(false);
      else if (act === 'history') historyMenu(b, i);
      else if (act === 'resume') resume(sid);
      else if (act === 'settings') IDE.openSettings('agent');
      else if (act === 'buy') Credits.open();
      else if (act === 'usage') Usage.open();
      else if (act === 'limits') IDE.openSettings('@id:barnagent.usage');
      else if (act === 'report') reportTurn(s, +b.dataset.k);
      else if (act === 'attach') { const p = IDE.activePath(); if (p) { ta.value += (ta.value && !ta.value.endsWith(' ') ? ' ' : '') + '@' + p + ' '; ta.focus(); } }
      else if (act === 'clearctx') { if (!running.has(sid)) { s.api = []; s.turns = []; s.title = 'New session'; save(); renderAll(); } }
    });
    area.addEventListener('change', e => {
      if (e.target.dataset.act === 'mode') { const s = sessions.find(x => x.id === e.target.closest('.apane').dataset.sid); s.mode = e.target.value; save(); }
    });
    area.addEventListener('keydown', e => {
      if (e.target.tagName === 'TEXTAREA' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        const pane = e.target.closest('.apane'); const v = e.target.value; e.target.value = ''; send(pane.dataset.sid, v);
      }
    });
    area.addEventListener('input', e => { if (e.target.tagName === 'TEXTAREA') { e.target.style.height = 'auto'; e.target.style.height = Math.min(180, e.target.scrollHeight) + 'px'; } });
    $('#sessionList').addEventListener('click', e => {
      const d = e.target.closest('[data-del]');
      if (d) { e.stopPropagation(); return remove(d.dataset.del); }
      const r = e.target.closest('[data-sid]');
      if (r) openSession(r.dataset.sid);
    });
    setInterval(() => { for (const sid of running.keys()) { const sm = $(`.apane[data-sid="${sid}"] .worked summary`); const s = sessions.find(x => x.id === sid); const t = s?.turns.at(-1); if (sm && t) sm.firstChild.textContent = `Working for ${fmtSecs(Math.round((Date.now() - t.start) / 1000))}`; } }, 1000);
  }

  function init() {
    if (typeof Account !== 'undefined' && Account.ready() && useCredits()) Account.refresh().catch(() => {});
    sessions = ls.get(KEY, []);
    panes = ls.get(PANES, []);
    bind();
    renderAll();
  }

  return { init, newSession, split, renderAll, send, get busy() { return running.size > 0; } };
})();
