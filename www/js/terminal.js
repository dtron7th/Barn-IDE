/* Barn IDE — built-in terminal. A browser can't run a real shell, so this is a
   project shell: file commands, git over GitHub, JavaScript, and preview control. */
const Terminal = (() => {
  let cwd = '';
  const hist = [];
  let hi = 0;
  let out, input, prompt;

  function print(text, cls = '') {
    const d = document.createElement('div');
    if (cls) d.className = cls;
    d.textContent = text;
    out.appendChild(d);
    out.scrollTop = out.scrollHeight;
  }
  const setPrompt = () => prompt.textContent = (IDE.project?.name || 'barn') + (cwd ? '/' + cwd : '') + ' $';
  const abs = p => {
    if (!p) return cwd;
    const parts = (p.startsWith('/') ? p.slice(1) : (cwd ? cwd + '/' : '') + p).split('/');
    const o = [];
    parts.forEach(x => x === '..' ? o.pop() : (x && x !== '.') && o.push(x));
    return o.join('/');
  };
  function args(line) {
    const a = [];
    line.replace(/"([^"]*)"|'([^']*)'|(\S+)/g, (m, d, s, w) => a.push(d ?? s ?? w));
    return a;
  }

  const HELP = `Barn IDE terminal
  ls [dir]            list files          cd <dir>        change folder
  cat <file>          print a file        open <file>     open in the editor
  touch <file>        new empty file      mkdir <dir>     new folder
  rm <path>           delete              mv <from> <to>  rename / move
  find <text>         search all files    echo <text> > <file>   write a file
  tree                show the folder tree
  preview [file]      open live preview   run <file.js>   run JS in the preview page
  js <code>           run JavaScript here (results print below)
  git status | git diff | git pull | git log | git commit -m "msg" | git push
  clone <owner/repo>  clone a GitHub repo zip             export the project as .zip
  clear               clear the screen    help            this list`;

  const cmds = {
    help: () => print(HELP, 'dim'),
    clear: () => out.textContent = '',
    pwd: () => print('/' + cwd),
    ls: a => {
      const dir = abs(a[0]);
      const items = IDE.listDir(dir);
      if (!items) return print('ls: no such folder: ' + (a[0] || dir), 'e');
      print(items.map(i => i.dir ? i.name + '/' : i.name).join('    ') || '(empty)');
    },
    tree: () => print(IDE.paths().join('\n') || '(empty)'),
    cd: a => {
      const d = abs(a[0] || '/');
      if (d && !IDE.isDir(d)) return print('cd: no such folder: ' + a[0], 'e');
      cwd = d; setPrompt();
    },
    cat: a => {
      const r = IDE.files.get(abs(a[0]));
      if (!r) return print('cat: not found: ' + a[0], 'e');
      print(r.binary ? `(binary file, ${r.size || 0} bytes)` : r.text);
    },
    open: a => IDE.openFile(abs(a[0])),
    touch: a => a.forEach(f => IDE.files.has(abs(f)) || IDE.createFile(abs(f), '')),
    mkdir: a => a.forEach(f => IDE.mkdir(abs(f))),
    rm: async a => { for (const f of a.filter(x => !x.startsWith('-'))) await IDE.deletePath(abs(f), true); },
    mv: a => IDE.renamePath(abs(a[0]), abs(a[1])),
    find: a => {
      const q = a.join(' ').toLowerCase(); let n = 0;
      for (const [p, r] of IDE.files) {
        if (r.binary) continue;
        (r.text || '').split('\n').forEach((l, i) => { if (n < 200 && l.toLowerCase().includes(q)) { n++; print(`${p}:${i + 1}: ${l.trim().slice(0, 140)}`); } });
      }
      print(n ? `${n} match${n > 1 ? 'es' : ''}` : 'no matches', 'dim');
    },
    echo: (a, line) => {
      const m = /^echo\s+(.*?)\s*(>>?)\s*(\S+)\s*$/.exec(line);
      if (!m) return print(a.join(' '));
      const text = m[1].replace(/^["']|["']$/g, '') + '\n', p = abs(m[3]);
      const r = IDE.files.get(p);
      if (m[2] === '>>' && r) IDE.setText(p, (r.text || '') + text); else if (r) IDE.setText(p, text); else IDE.createFile(p, text);
    },
    preview: a => IDE.openPreview(a[0] ? abs(a[0]) : undefined),
    run: a => IDE.runJs(abs(a[0])),
    js: (a, line) => {
      const code = line.replace(/^js\s+/, '');
      try { const r = (0, eval)(code); print(typeof r === 'string' ? r : JSON.stringify(r, null, 1) ?? String(r), 'ok'); }
      catch (e) { print(String(e), 'e'); }
    },
    clone: a => IDE.cloneDialog(a[0]),
    zip: () => IDE.exportZip(),
    git: async a => {
      const sub = a[0];
      if (sub === 'status') {
        const ch = IDE.changes();
        print('On branch ' + (IDE.project.gh?.branch || '(local project — no GitHub repo)'));
        print(ch.length ? ch.map(c => `  ${c.status}  ${c.path}`).join('\n') : 'nothing to commit, working tree clean', ch.length ? 'w' : 'dim');
      } else if (sub === 'diff') {
        IDE.changes().forEach(c => print(`${c.status} ${c.path}  +${c.add} -${c.del}`));
      } else if (sub === 'pull') await IDE.gitPull();
      else if (sub === 'log') await IDE.gitLog();
      else if (sub === 'commit' || sub === 'push') {
        const mi = a.indexOf('-m');
        const msg = mi >= 0 ? a[mi + 1] : (sub === 'push' ? '' : null);
        if (sub === 'commit' && !msg) return print('usage: git commit -m "message"  (commit also pushes to GitHub)', 'w');
        await IDE.gitCommit(msg || 'Update from Barn IDE');
      } else print('git: try status, diff, pull, log, commit -m "msg", push', 'w');
    }
  };

  async function exec(line) {
    line = line.trim();
    if (!line) return;
    print(prompt.textContent + ' ' + line, 'cmd');
    hist.push(line); hi = hist.length;
    const a = args(line), c = a.shift();
    const fn = cmds[c];
    if (!fn) return print(`${c}: command not found — type help`, 'e');
    try { await fn(a, line); } catch (e) { print(e.message || String(e), 'e'); }
  }

  function init() {
    out = $('#termOut'); input = $('#termIn'); prompt = $('#termPrompt');
    setPrompt();
    print('Barn IDE terminal — type help to see commands.', 'dim');
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { exec(input.value); input.value = ''; }
      else if (e.key === 'ArrowUp') { hi = Math.max(0, hi - 1); input.value = hist[hi] || ''; e.preventDefault(); }
      else if (e.key === 'ArrowDown') { hi = Math.min(hist.length, hi + 1); input.value = hist[hi] || ''; e.preventDefault(); }
      else if (e.key === 'Tab') {
        e.preventDefault();
        const parts = input.value.split(' '), last = parts.pop(), full = abs(last);
        const hit = IDE.paths().find(p => p.startsWith(full) && p !== full);
        if (hit) { parts.push((cwd && hit.startsWith(cwd + '/') ? hit.slice(cwd.length + 1) : hit)); input.value = parts.join(' '); }
      }
    });
  }

  return { init, print, exec, setPrompt, reset() { cwd = ''; setPrompt(); }, clear() { out.textContent = ''; } };
})();
