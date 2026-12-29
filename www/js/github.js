/* Barn IDE — GitHub sync over the REST API (clone, pull, commit & push). */
const GH = (() => {
  const token = () => { try { return localStorage.getItem('barn.ghToken') || ''; } catch { return ''; } };

  async function api(path, opt = {}) {
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (token()) headers.Authorization = 'Bearer ' + token();
    if (opt.body) headers['Content-Type'] = 'application/json';
    const r = await fetch('https://api.github.com' + path, { ...opt, headers });
    if (!r.ok) {
      let m = `GitHub ${r.status}`;
      try { const j = await r.json(); if (j.message) m += ': ' + j.message; } catch {}
      if (r.status === 401) m += ' — check your GitHub token in Settings.';
      if (r.status === 404 && !token()) m += ' — private repos need a GitHub token in Settings.';
      throw new Error(m);
    }
    return r.status === 204 ? null : r.json();
  }

  function parse(input) {
    const s = String(input).trim().replace(/\.git$/, '');
    const m = /github\.com[/:]([^/\s]+)\/([^/\s#?]+)/.exec(s) || /^([\w.-]+)\/([\w.-]+)$/.exec(s);
    if (!m) throw new Error('Enter a repo like owner/name or a github.com link.');
    return { owner: m[1], repo: m[2] };
  }

  const enc = s => s.split('/').map(encodeURIComponent).join('/');

  async function head(owner, repo, branch) {
    const ref = await api(`/repos/${owner}/${repo}/git/ref/heads/${enc(branch)}`);
    const commit = await api(`/repos/${owner}/${repo}/git/commits/${ref.object.sha}`);
    return { commit: ref.object.sha, tree: commit.tree.sha };
  }

  async function pool(items, n, fn) {
    let i = 0;
    const run = async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
  }

  async function blob(owner, repo, sha) {
    const b = await api(`/repos/${owner}/${repo}/git/blobs/${sha}`);
    return b.content || '';
  }

  /* A file of a public repo, from GitHub's file server. It needs no token and doesn't use up the API's
     60 requests an hour, so a whole repo can be imported. If it can't answer, the API is asked instead. */
  async function rawFile(owner, repo, commit, f) {
    for (let k = 0; k < 3; k++) {
      try {
        const r = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${commit}/${enc(f.path)}`);
        if (r.ok) return bytesToB64(new Uint8Array(await r.arrayBuffer()));
        if (r.status !== 429 && r.status < 500) break;
      } catch {}
      await new Promise(d => setTimeout(d, 800 * (k + 1)));
    }
    return blob(owner, repo, f.sha);
  }

  /* Turn base64 from GitHub into a file record (text when it decodes cleanly) */
  function toRecord(path, b64, sha, size, forceBinary) {
    if (!forceBinary) {
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(b64ToBytes(b64));
        if (!text.includes('\u0000')) return { path, text, orig: text, sha, size, binary: false };
      } catch {}
    }
    return { path, b64: b64.replace(/\s/g, ''), binary: true, sha, size, origSha: sha };
  }

  /* Clone: list the tree, then download each file */
  async function clone(input, branch, { binaries = true, maxBytes = 1.5e6, onProgress = () => {} } = {}) {
    const { owner, repo } = parse(input);
    const info = await api(`/repos/${owner}/${repo}`);
    branch = branch || info.default_branch;
    const h = await head(owner, repo, branch);
    const tree = await api(`/repos/${owner}/${repo}/git/trees/${h.tree}?recursive=1`);
    const blobs = tree.tree.filter(t => t.type === 'blob');
    const files = [], skipped = [];
    const todo = blobs.filter(b => {
      const bin = BINARY_EXT.has(extOf(b.path));
      if (b.size > maxBytes || (bin && !binaries)) { skipped.push(b); return false; }
      return true;
    });
    let n = 0;
    await pool(todo, 6, async b => {
      const b64 = info.private ? await blob(owner, repo, b.sha) : await rawFile(owner, repo, h.commit, b);
      files.push(toRecord(b.path, b64, b.sha, b.size, BINARY_EXT.has(extOf(b.path))));
      onProgress(++n, todo.length, b.path);
    });
    /* Skipped files stay listed so the explorer and commits know they exist */
    skipped.forEach(b => files.push({ path: b.path, binary: true, stub: true, sha: b.sha, origSha: b.sha, size: b.size }));
    return {
      name: repo,
      gh: { owner, repo, branch, commit: h.commit, tree: h.tree, private: info.private, url: info.html_url },
      files, truncated: tree.truncated, skipped: skipped.length
    };
  }

  /* Download one stub file on demand (large or skipped binary) */
  async function fetchStub(gh, rec) {
    const b64 = await blob(gh.owner, gh.repo, rec.sha);
    return toRecord(rec.path, b64, rec.sha, rec.size, BINARY_EXT.has(extOf(rec.path)));
  }

  /* Pull: fast-forward files that weren't changed on this device */
  async function pull(gh, files, onProgress = () => {}) {
    const h = await head(gh.owner, gh.repo, gh.branch);
    if (h.commit === gh.commit) return { upToDate: true };
    const tree = await api(`/repos/${gh.owner}/${gh.repo}/git/trees/${h.tree}?recursive=1`);
    const remote = new Map(tree.tree.filter(t => t.type === 'blob').map(t => [t.path, t]));
    const updates = [], removals = [], conflicts = [];
    for (const [path, t] of remote) {
      const loc = files.get(path);
      if (loc && (loc.sha === t.sha)) continue;
      const changedHere = loc && (loc.binary ? loc.sha !== loc.origSha : loc.text !== loc.orig);
      if (changedHere) { conflicts.push(path); continue; }
      updates.push(t);
    }
    for (const [path, loc] of files) {
      if (!remote.has(path) && loc.sha) {
        const changedHere = loc.binary ? false : loc.text !== loc.orig;
        if (changedHere) conflicts.push(path); else removals.push(path);
      }
    }
    const fetched = [];
    let n = 0;
    await pool(updates, 6, async t => {
      if (t.size > 1.5e6) fetched.push({ path: t.path, binary: true, stub: true, sha: t.sha, origSha: t.sha, size: t.size });
      else fetched.push(toRecord(t.path, await blob(gh.owner, gh.repo, t.sha), t.sha, t.size, BINARY_EXT.has(extOf(t.path))));
      onProgress(++n, updates.length, t.path);
    });
    return { head: h, fetched, removals, conflicts };
  }

  /* Commit and push: blobs → tree → commit → move the branch */
  async function commit(gh, changes, message) {
    const { owner, repo, branch } = gh;
    const ref = await api(`/repos/${owner}/${repo}/git/ref/heads/${enc(branch)}`);
    if (ref.object.sha !== gh.commit) throw new Error('GitHub has newer commits on ' + branch + '. Pull first, then push again.');
    const entries = [], shas = {};
    await pool(changes.filter(c => c.status !== 'D'), 4, async c => {
      const body = c.rec.binary ? { content: c.rec.b64, encoding: 'base64' } : { content: c.rec.text, encoding: 'utf-8' };
      const b = await api(`/repos/${owner}/${repo}/git/blobs`, { method: 'POST', body: JSON.stringify(body) });
      shas[c.path] = b.sha;
      entries.push({ path: c.path, mode: '100644', type: 'blob', sha: b.sha });
    });
    changes.filter(c => c.status === 'D').forEach(c => entries.push({ path: c.path, mode: '100644', type: 'blob', sha: null }));
    const tree = await api(`/repos/${owner}/${repo}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: gh.tree, tree: entries }) });
    const cm = await api(`/repos/${owner}/${repo}/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree: tree.sha, parents: [gh.commit] }) });
    await api(`/repos/${owner}/${repo}/git/refs/heads/${enc(branch)}`, { method: 'PATCH', body: JSON.stringify({ sha: cm.sha }) });
    return { commit: cm.sha, tree: tree.sha, shas, url: cm.html_url };
  }

  async function user() { return api('/user'); }
  async function branches(gh) { return (await api(`/repos/${gh.owner}/${gh.repo}/branches?per_page=100`)).map(b => b.name); }
  async function log(gh) { return api(`/repos/${gh.owner}/${gh.repo}/commits?sha=${encodeURIComponent(gh.branch)}&per_page=15`); }

  return { api, parse, clone, pull, commit, fetchStub, user, branches, log, token };
})();
