/* Barn IDE — Code Graph parser.
   Turns source code of (almost) any language into a tree of blocks for the graph window, and keeps
   the exact character ranges of each block, so the graph can edit the code by splicing text.
   Node: { kind, title, pins[], note, ls (lead start), s (start), he (head end), te (tail start), e (end), body: Node[] | null }
     lead = src[ls, s)   whitespace and comments before the block (comments show as the node's note)
     head = src[s, he)   leaf: the whole statement · block: everything up to and including the opening { / : / tag
     body = children inside the block · tail = src[te, e) closing } / end tag / end
   Families: brace (C, C++, C#, Java, JS, TS, Go, Rust, PHP, Swift, Kotlin, Dart, CSS, SQL…),
   indent (Python, YAML), keyword-end (Ruby, Lua, shell, Elixir, Julia), markup (HTML, XML, SVG, Vue), lines (everything else). */
const GraphParse = (() => {
  const FAM = {
    javascript: 'brace', typescript: 'brace', c: 'brace', cpp: 'brace', csharp: 'brace', java: 'brace', go: 'brace', rust: 'brace',
    php: 'brace', swift: 'brace', kotlin: 'brace', dart: 'brace', scala: 'brace', 'objective-c': 'brace', powershell: 'brace', perl: 'brace',
    groovy: 'brace', json: 'brace', css: 'brace', scss: 'brace', less: 'brace', sql: 'brace', hlsl: 'brace', glsl: 'brace', shaderlab: 'brace',
    solidity: 'brace', r: 'brace', graphql: 'brace', proto: 'brace',
    python: 'indent', yaml: 'indent', coffeescript: 'indent',
    ruby: 'kwend', lua: 'kwend', shell: 'kwend', elixir: 'kwend', julia: 'kwend', bat: 'lines',
    html: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', svelte: 'markup', handlebars: 'markup', razor: 'markup'
  };
  const HASH = new Set(['python', 'yaml', 'ruby', 'shell', 'perl', 'powershell', 'r', 'elixir', 'julia', 'coffeescript']);
  const DASH = new Set(['sql', 'lua']);
  const ASI = new Set(['javascript', 'typescript', 'go', 'kotlin', 'swift', 'scala', 'dart', 'groovy', 'r']);
  const NO_LINE = new Set(['css', 'json']);
  const family = lang => FAM[lang] || 'lines';

  /* ---------- brace languages ---------- */
  function cfg(lang) {
    return {
      lang, line: NO_LINE.has(lang) ? [] : HASH.has(lang) ? ['#'] : DASH.has(lang) ? ['--'] : lang === 'php' ? ['//', '#'] : ['//'],
      block: !HASH.has(lang) || lang === 'powershell' ? [['/*', '*/']] : [], asi: ASI.has(lang), pre: ['c', 'cpp', 'objective-c', 'csharp', 'hlsl', 'glsl'].includes(lang),
      css: ['css', 'scss', 'less'].includes(lang), tpl: lang === 'javascript' || lang === 'typescript'
    };
  }
  function skipStr(src, i, b) {
    const q = src[i]; i++;
    while (i < b) { const c = src[i]; if (c === '\\') { i += 2; continue; } if (c === q) return i + 1; if (c === '\n' && q !== '`') return i; i++; }
    return b;
  }
  /* skips whitespace and comments; returns index of first code char */
  function skipTrivia(src, i, b, c) {
    for (;;) {
      while (i < b && /\s/.test(src[i])) i++;
      let hit = false;
      for (const t of c.line) if (src.startsWith(t, i) && !(c.pre && t === '#')) { const n = src.indexOf('\n', i); i = n < 0 || n > b ? b : n; hit = true; break; }
      if (!hit) for (const [o, cl] of c.block) if (src.startsWith(o, i)) { const n = src.indexOf(cl, i + o.length); i = n < 0 || n + cl.length > b ? b : n + cl.length; hit = true; break; }
      if (!hit) return i;
    }
  }
  function isComment(src, i, c) {
    for (const t of c.line) if (src.startsWith(t, i)) return 'line';
    for (const [o] of c.block) if (src.startsWith(o, i)) return 'block';
    return null;
  }
  function parseBrace(src, a, b, c, depth = 0) {
    const out = [];
    let i = a;
    while (i < b) {
      const s = skipTrivia(src, i, b, c);
      if (s >= b) break;
      let k = s, d = 0, fb = -1, fbd = 0, fbc = -1, end = -1;
      const lineStart = src.lastIndexOf('\n', s - 1) + 1;
      const preproc = c.pre && src[s] === '#';
      while (k < b) {
        const ch = src[k];
        if (preproc) { if (ch === '\n' && src[k - 1] !== '\\') { end = k; break; } k++; continue; }
        if (ch === '"' || ch === "'" || (ch === '`' && c.tpl)) { if (ch === "'" && c.lang === 'rust' && /[a-z_]/i.test(src[k + 1]) && src[k + 2] !== "'") { k++; continue; } k = skipStr(src, k, b); continue; }
        const cm = isComment(src, k, c);
        if (cm === 'line') { const n = src.indexOf('\n', k); k = n < 0 || n > b ? b : n; continue; }
        if (cm === 'block') { const cl = c.block[0][1], n = src.indexOf(cl, k + 2); k = n < 0 || n + cl.length > b ? b : n + cl.length; continue; }
        if (ch === '(' || ch === '[' || ch === '{') {
          d++;
          if (ch === '{' && fb < 0) { fb = k; fbd = d; }
        } else if (ch === ')' || ch === ']' || ch === '}') {
          if (d === 0) { end = k; break; } // a stray closer ends the statement before it
          if (ch === '}' && fb >= 0 && fbc < 0 && d === fbd) fbc = k;
          d--;
          if (d === 0 && ch === '}') {
            let n = k + 1; while (n < b && (src[n] === ' ' || src[n] === '\t' || src[n] === '\r')) n++;
            const nc = src[n];
            const more = nc === ';' || nc === ',' || nc === ')' || nc === '.' || nc === '?' || nc === ':' || nc === '=' || (nc === '\n' && /^\s*\./.test(src.slice(n, n + 40)));
            if (!more && !c.css) { end = k + 1; break; }
            if (c.css) { end = k + 1; break; }
          }
        } else if (d === 0 && ch === ';') { end = k + 1; break; }
        else if (d === 0 && ch === '\n' && c.asi) {
          const before = src.slice(s, k).replace(/\s+$/, '');
          const last = before.slice(-1);
          let n = k + 1; while (n < b && /\s/.test(src[n])) n++;
          const nx = src[n] || '';
          if (before && !/[,([{+\-*/%=&|<>!?:.\\]$/.test(last) && !/^[.)\]}?:+\-*/,&|=]/.test(nx) && !/^(else|catch|finally)\b/.test(src.slice(n, n + 8))) { end = k; break; }
        }
        k++;
      }
      if (end < 0) end = b;
      if (end <= s) { i = end + 1; continue; }
      const text = src.slice(s, end);
      const node = { ls: i, s, e: end, he: end, te: end, body: null, depth };
      const oneLine = !/\n/.test(text.trim()) && text.length < 140;
      if (fb >= 0 && fbc >= 0 && fbc < end && !preproc && !(oneLine && !c.css)) {
        node.he = fb + 1; node.te = fbc;
        node.body = parseBrace(src, fb + 1, fbc, c, depth + 1);
      }
      void lineStart;
      out.push(node);
      i = end;
    }
    return out;
  }

  /* ---------- indentation languages (Python, YAML) ---------- */
  function lines(src) {
    const L = []; let p = 0;
    while (p <= src.length) { const n = src.indexOf('\n', p); const e = n < 0 ? src.length : n; L.push({ s: p, e }); if (n < 0) break; p = n + 1; }
    return L;
  }
  const indentW = t => { let w = 0; for (const ch of t) { if (ch === ' ') w++; else if (ch === '\t') w += 4; else break; } return w; };
  function parseIndent(src, lang) {
    const L = lines(src), py = lang !== 'yaml';
    // logical lines: join open brackets / backslashes / triple-quoted strings
    const logical = [];
    for (let i = 0; i < L.length; i++) {
      const t = src.slice(L[i].s, L[i].e);
      if (!t.trim() || /^\s*#/.test(t)) continue;
      let j = i, d = 0, tri = null;
      for (;;) {
        const lt = src.slice(L[j].s, L[j].e);
        for (let k = 0; k < lt.length; k++) {
          const ch = lt[k];
          if (tri) { if (lt.startsWith(tri, k)) { tri = null; k += 2; } continue; }
          if (py && (lt.startsWith('"""', k) || lt.startsWith("'''", k))) { tri = lt.slice(k, k + 3); k += 2; continue; }
          if (ch === '#') break;
          if (ch === '"' || ch === "'") { const q = ch; k++; while (k < lt.length && lt[k] !== q) { if (lt[k] === '\\') k++; k++; } continue; }
          if ('([{'.includes(ch)) d++; else if (')]}'.includes(ch)) d--;
        }
        if ((d > 0 || tri || /\\\s*$/.test(lt)) && j + 1 < L.length) { j++; continue; }
        break;
      }
      logical.push({ s: L[i].s + (t.length - t.trimStart().length), e: L[j].e, ind: indentW(t), ls: L[i].s });
      i = j;
    }
    function build(from, to, minInd, prevEnd, depth) {
      const out = [];
      let i = from, last = prevEnd;
      while (i < to) {
        const l = logical[i];
        const text = src.slice(l.s, l.e).replace(/\s+$/, '');
        const node = { ls: last, s: l.s, e: l.s + text.length, he: l.s + text.length, te: l.s + text.length, body: null, depth };
        let j = i + 1;
        while (j < to && logical[j].ind > l.ind) j++;
        const opens = py ? /:\s*(#.*)?$/.test(text) : /:\s*(#.*)?$/.test(text) || (j > i + 1);
        if (j > i + 1 && opens) {
          node.body = build(i + 1, j, l.ind + 1, node.he, depth + 1);
          const lastKid = node.body[node.body.length - 1];
          node.e = node.te = lastKid ? lastKid.e : node.he;
        } else if (j > i + 1) { j = i + 1; }
        out.push(node);
        last = node.e;
        i = j;
      }
      return out;
    }
    void lines;
    return build(0, logical.length, 0, 0, 0);
  }

  /* ---------- keyword … end languages (Ruby, Lua, shell, Elixir, Julia) ---------- */
  const KW = {
    ruby: { open: /^(def|class|module|if|unless|while|until|for|case|begin)\b|\bdo(\s*\|[^|]*\|)?\s*(#.*)?$/, close: /^end\b/, mid: /^(else|elsif|when|rescue|ensure)\b/ },
    lua: { open: /^(local\s+)?function\b|\b(then|do)\s*(--.*)?$|^repeat\b|=\s*function\b/, close: /^(end\b|until\b)/, mid: /^(else|elseif)\b/ },
    shell: { open: /\b(then|do)\s*(#.*)?$|^case\b|\{\s*(#.*)?$/, close: /^(fi|done|esac)\b|^\}/, mid: /^(else|elif)\b/ },
    elixir: { open: /\bdo\s*(#.*)?$|\bfn\b.*->\s*$/, close: /^end\b/, mid: /^(else|rescue|catch|after)\b/ },
    julia: { open: /^(function|module|struct|mutable struct|if|for|while|let|begin|try|macro|quote)\b|\bdo(\s+\w+)?\s*$/, close: /^end\b/, mid: /^(else|elseif|catch|finally)\b/ }
  };
  function parseKw(src, lang) {
    const k = KW[lang] || KW.ruby, L = lines(src), hash = lang === 'lua' ? '--' : '#';
    let i = 0;
    function block(depth, prevEnd) {
      const out = []; let last = prevEnd;
      while (i < L.length) {
        const raw = src.slice(L[i].s, L[i].e), t = raw.trim();
        if (!t || t.startsWith(hash)) { i++; continue; }
        if (depth > 0 && k.close.test(t)) break;
        const s = L[i].s + raw.length - raw.trimStart().length, e0 = s + t.length;
        const node = { ls: last, s, e: e0, he: e0, te: e0, body: null, depth };
        i++;
        // else / elsif lines are plain steps inside the block; one-line blocks ("… end") stay single steps
        if (!k.mid.test(t) && k.open.test(t) && !/\bend\s*$/.test(t)) {
          node.body = block(depth + 1, e0);
          const kid = node.body[node.body.length - 1];
          node.te = kid ? kid.e : e0;
          if (i < L.length && k.close.test(src.slice(L[i].s, L[i].e).trim())) { const r = src.slice(L[i].s, L[i].e); node.e = L[i].s + r.trimEnd().length; i++; }
          else node.e = node.te;
        }
        out.push(node); last = node.e;
      }
      return out;
    }
    return block(0, 0);
  }

  /* ---------- markup (HTML, XML, SVG, Vue) ---------- */
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', '!doctype']);
  function parseMarkup(src, a, b, depth, lang) {
    const out = []; let i = a, last = a;
    while (i < b) {
      let s = i; while (s < b && /\s/.test(src[s])) s++;
      if (s >= b) break;
      if (src.startsWith('<!--', s)) { const n = src.indexOf('-->', s); i = n < 0 ? b : Math.min(b, n + 3); continue; } // comments → lead
      if (src.startsWith('</', s)) { i = b; break; }
      if (src[s] === '<' && /[a-z!?]/i.test(src[s + 1] || '')) {
        let k = s + 1, q = null;
        while (k < b) { const ch = src[k]; if (q) { if (ch === q) q = null; } else if (ch === '"' || ch === "'") q = ch; else if (ch === '>') break; k++; }
        const he = Math.min(b, k + 1), tagText = src.slice(s, he);
        const name = ((/^<\s*([!?\w:-]+)/.exec(tagText) || [])[1] || '').toLowerCase();
        const node = { ls: last, s, he, te: he, e: he, body: null, depth, tag: name };
        const selfClose = /\/\s*>$/.test(tagText) || VOID.has(name) || name.startsWith('!') || name.startsWith('?');
        if (!selfClose) {
          const close = new RegExp('</\\s*' + name.replace(/[-:]/g, '\\$&') + '\\s*>', 'ig');
          if (name === 'script' || name === 'style') {
            close.lastIndex = he; const m = close.exec(src);
            const te = m && m.index < b ? m.index : b;
            node.te = te; node.e = m && m.index < b ? m.index + m[0].length : b;
            const sub = name === 'style' ? 'css' : /type=["'](text\/)?(x-)?(template|html)/i.test(tagText) ? null : 'javascript';
            node.body = sub ? parseBrace(src, he, te, cfg(sub), depth + 1) : [];
            node.sub = sub;
          } else {
            // find the matching close tag, counting nested tags with the same name
            const open = new RegExp('<\\s*' + name.replace(/[-:]/g, '\\$&') + '(\\s[^>]*)?>|</\\s*' + name.replace(/[-:]/g, '\\$&') + '\\s*>', 'ig');
            open.lastIndex = he; let lvl = 1, m;
            while ((m = open.exec(src)) && m.index < b) { if (m[0][1] === '/') { lvl--; if (!lvl) break; } else if (!/\/\s*>$/.test(m[0])) lvl++; }
            if (m && m.index < b && !lvl) { node.te = m.index; node.e = m.index + m[0].length; node.body = parseMarkup(src, he, m.index, depth + 1, lang); }
          }
        }
        out.push(node); last = node.e; i = node.e;
        continue;
      }
      // text run up to the next tag
      let n = src.indexOf('<', s); if (n < 0 || n > b) n = b;
      const text = src.slice(s, n).replace(/\s+$/, '');
      if (text) out.push({ ls: last, s, he: s + text.length, te: s + text.length, e: s + text.length, body: null, depth, text: true });
      last = s + text.length; i = n === s ? s + 1 : n;
    }
    return out;
  }

  /* ---------- anything else: blocks separated by blank lines ---------- */
  function parseLines(src, lang) {
    const out = []; let last = 0;
    const re = lang === 'markdown' ? /(^|\n)(?=#{1,6}\s)|\n\s*\n/g : /\n\s*\n/g;
    const cuts = [0]; let m;
    while ((m = re.exec(src))) { cuts.push(m.index + (m[1] ? 1 : 0)); if (!m[0].length) re.lastIndex++; }
    cuts.push(src.length);
    for (let i = 0; i < cuts.length - 1; i++) {
      const chunk = src.slice(cuts[i], cuts[i + 1]);
      const t = chunk.trim(); if (!t) continue;
      const s = cuts[i] + chunk.indexOf(t[0]), e = s + t.length;
      if (s < last) continue;
      out.push({ ls: last, s, e, he: e, te: e, body: null, depth: 0 }); last = e;
    }
    return out;
  }

  /* ---------- naming blocks like Unreal nodes ---------- */
  const firstLine = t => (t.split('\n').find(l => l.trim()) || '').trim();
  function splitArgs(t) {
    const out = []; let d = 0, cur = '', q = null;
    for (const ch of t) {
      if (q) { cur += ch; if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { q = ch; cur += ch; continue; }
      if ('([{<'.includes(ch)) d++; else if (')]}>'.includes(ch)) d--;
      if (ch === ',' && d === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  const parens = t => { const a = t.indexOf('('); if (a < 0) return ''; let d = 0; for (let i = a; i < t.length; i++) { if (t[i] === '(') d++; else if (t[i] === ')') { d--; if (!d) return t.slice(a + 1, i); } } return t.slice(a + 1); };
  /* the condition / loop header without brackets, braces or a trailing then / do / : */
  function cond(r) {
    r = r.replace(/\{[\s\S]*$/, '').replace(/\s*(then|do|:)\s*$/, '').trim();
    if (r.startsWith('(')) { const inner = parens(r); if (inner.length === r.length - 2) r = inner; }
    return r;
  }
  const clip = (t, n = 44) => (t = t.replace(/\s+/g, ' ').trim()).length > n ? t.slice(0, n - 1) + '…' : t;
  function classify(n, src, lang) {
    const head = src.slice(n.s, n.he), h = firstLine(head).replace(/\s*\{\s*$/, '');
    const fam = family(lang);
    const pin = (name, val) => ({ name, val: val == null ? '' : clip(String(val), 32) });
    const lead = src.slice(n.ls, n.s);
    const notes = lead.split('\n').map(l => l.trim()).filter(l => /^(\/\/|#(?!include|define|if|endif|pragma|import)|--|\/\*|\*|<!--)/.test(l)).map(l => l.replace(/^(\/\/+|#+|--+|\/\*+|\*+\/?|<!--)\s?|\s*(\*\/|-->)$/g, '')).filter(Boolean);
    n.note = notes.length ? clip(notes.join(' '), 90) : '';
    if (fam === 'markup' && !n.sub && n.parentSub) {} // (script/style children are classified by their own language below)
    if (n.text) return Object.assign(n, { kind: 'text', title: 'Text', pins: [pin('', clip(head, 40))] });
    if (n.tag != null) {
      const id = (/\bid=["']([^"']+)/.exec(head) || [])[1], cls = (/\bclass=["']([^"']+)/.exec(head) || [])[1];
      const attrs = [...head.matchAll(/\s([:@\w-]+)(?:=("[^"]*"|'[^']*'|[^\s>]+))?/g)].filter(m => m[1] !== 'id' && m[1] !== 'class').slice(0, 4).map(m => pin(m[1], (m[2] || '').replace(/^["']|["']$/g, '')));
      return Object.assign(n, { kind: n.tag.startsWith('!') ? 'import' : 'element', title: n.tag.startsWith('!') ? h : `<${n.tag}>`, sub: n.sub, pins: n.tag.startsWith('!') ? [] : [...(id ? [pin('id', id)] : []), ...(cls ? [pin('class', cls)] : []), ...attrs] });
    }
    if (['css', 'scss', 'less'].includes(lang) || n.css) {
      if (n.body) return Object.assign(n, { kind: /^@/.test(h) ? 'at' : 'rule', title: clip(h, 40), pins: [] });
      const m = /^([\w-]+|--[\w-]+)\s*:\s*([\s\S]*?);?\s*$/.exec(head.trim());
      if (m) return Object.assign(n, { kind: 'prop', title: m[1], pins: [pin('', m[2])] });
      return Object.assign(n, { kind: 'stmt', title: clip(h, 40), pins: [] });
    }
    let m;
    const t = h.replace(/^(export\s+(default\s+)?|public\s+|private\s+|protected\s+|internal\s+|static\s+|async\s+|override\s+|virtual\s+|final\s+|abstract\s+|pub(\(\w+\))?\s+|inline\s+|extern\s+|unsafe\s+|open\s+|suspend\s+)+/, '');
    if ((m = /^(class|struct|interface|enum|trait|impl|module|namespace|record|object|union|protocol|extension|type\s+\w+\s+struct|data\s+class|sealed\s+class|mixin)\b\s*([\w.<>:, ]*)/.exec(t)))
      return Object.assign(n, { kind: 'class', title: `${m[1].split(/\s+/)[0][0].toUpperCase() + m[1].split(/\s+/)[0].slice(1)} ${clip(m[2].split(/[\s:{(<]/)[0] || '', 28)}`.trim(), pins: [] });
    if ((m = /^(?:def|fn|func|fun|function\*?|sub|proc|macro|method)\s+([\w.$]+|\([^)]*\)\s*\w+)\s*(\(|<)/.exec(t)) || (m = /^(?:local\s+)?function\s+([\w.:]+)\s*\(/.exec(t)))
      return Object.assign(n, { kind: 'function', title: 'Function ' + clip(m[1], 30), pins: splitArgs(parens(t)).map(a => pin(a.split(/[=:]/)[0].replace(/^(\.\.\.|&|\*)/, '').split(/\s+/).pop(), '')) });
    if ((m = /^(?:const|let|var|val|final)?\s*([\w$]+)\s*[:=]\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::\s*[\w<>[\]]+\s*)?=>|[\w$]+\s*=>|lambda\b)/.exec(t)))
      return Object.assign(n, { kind: 'function', title: 'Function ' + clip(m[1], 30), pins: splitArgs(parens(t)).map(a => pin(a.split(/[=:]/)[0].trim(), '')) });
    if (n.body && (m = /^(?:[\w:<>,*&[\]\s]+?\s+[*&]?)?([\w:~]+)\s*\(([^;]*)\)\s*(?:const|noexcept|override|throws\s+[\w, .]+|->\s*[^{]+|:\s*[^{]+)*\s*$/.exec(t)) && !/^(if|for|while|switch|catch|return|else|using|foreach|lock|fixed|when|elif)\b/.test(t))
      return Object.assign(n, { kind: 'function', title: 'Function ' + clip(m[1], 30), pins: splitArgs(m[2]).map(a => pin(a.split('=')[0].trim().split(/\s+/).pop().replace(/^[*&]+/, ''), '')) });
    if ((m = /^(?:\}\s*)?(else\s+if|elif|elsif|elseif|if|unless|guard)\b([\s\S]*)$/.exec(t)))
      return Object.assign(n, { kind: 'branch', title: /else|el/.test(m[1]) ? 'Else If' : 'Branch', pins: [pin('Condition', cond(m[2]))] });
    if (/^(?:\}\s*)?else\b/.test(t)) return Object.assign(n, { kind: 'branch', title: 'Else', pins: [] });
    if ((m = /^(switch|match|case|select|when)\b([\s\S]*)$/.exec(t)))
      return Object.assign(n, { kind: 'branch', title: m[1] === 'case' && n.body == null ? 'Case' : 'Switch', pins: [pin('Value', cond(m[2]))] });
    if ((m = /^(for|foreach|while|until|loop|do|repeat)\b([\s\S]*)$/.exec(t))) {
      const c = cond(m[2]);
      return Object.assign(n, { kind: 'loop', title: { for: /\b(in|of)\b|[^:]:[^:]/.test(c) && !/;/.test(c) ? 'For Each Loop' : 'For Loop', foreach: 'For Each Loop', while: 'While Loop', until: 'Until Loop', loop: 'Loop', do: 'Do Loop', repeat: 'Repeat Loop' }[m[1]] || 'Loop', pins: c ? [pin('', c)] : [] });
    }
    if (/^(try|catch|except|finally|rescue|ensure|with|using\s*\(|defer)\b/.test(t)) return Object.assign(n, { kind: 'try', title: clip(t.split(/[\s({:]/)[0].replace(/^./, c => c.toUpperCase()), 20), pins: [pin('', parens(t) || t.replace(/^\w+\s*/, '').replace(/:$/, ''))] });
    if ((m = /^(return|yield|throw|raise|break|continue|exit)\b\s*([\s\S]*?);?\s*$/.exec(t))) return Object.assign(n, { kind: 'return', title: { return: 'Return Node', yield: 'Yield', throw: 'Throw', raise: 'Raise', break: 'Break', continue: 'Continue', exit: 'Exit' }[m[1]], pins: m[2] ? [pin('', m[2])] : [] });
    if ((m = /^(#include|#import|import|from|using|require|require_relative|use|package|extern crate|@import|load|source)\b\s*([\s\S]*?);?\s*$/.exec(t)) || (m = /^(?:const|let|var|local)\s+[\w${}\s,]+=\s*(require)\s*\(([^)]*)\)/.exec(t)))
      return Object.assign(n, { kind: 'import', title: 'Import', pins: [pin('', m[2])] });
    if (/^#(define|if|ifdef|ifndef|endif|pragma|else|elif|undef)\b/.test(t)) return Object.assign(n, { kind: 'import', title: clip(t.split(/\s/)[0], 12), pins: [pin('', t.replace(/^#\w+\s*/, ''))] });
    if ((m = /^(?:const|let|var|val|final|static|readonly|auto|local|my|our|dim|declare|export)?\s*(?:[\w<>[\]:,*&?]+\s+)*?([\w$.[\]]+)\s*(?::\s*[\w<>[\]|, ]+)?\s*(\+=|-=|\*=|\/=|:=|=(?!=|>))\s*([\s\S]*?);?\s*$/.exec(t)) && !/^(if|while|for|return)\b/.test(t))
      return Object.assign(n, { kind: 'var', title: (/^(const|let|var|val|final|auto|local|my|int|float|double|string|bool|char|long|String|var)\b/.test(t) ? 'Make ' : 'SET ') + clip(m[1], 26), pins: [pin(m[2] === '=' || m[2] === ':=' ? '' : m[2], m[3])] });
    if ((m = /^(?:await\s+|new\s+|go\s+|defer\s+|yield\s+)?([\w$.:\->\[\]]+?)\s*(?:<[^>]*>)?\s*\(/.exec(t)))
      return Object.assign(n, { kind: 'call', title: clip(m[1].split(/\.|->|::/).slice(-2).join('.'), 30), pins: splitArgs(parens(t)).slice(0, 5).map((a, i) => pin('', a)) });
    if (n.body) return Object.assign(n, { kind: 'block', title: clip(h || 'Block', 36), pins: [] });
    return Object.assign(n, { kind: 'stmt', title: clip(h, 36), pins: [] });
  }

  /* ---------- public ---------- */
  function parse(src, lang) {
    const fam = family(lang);
    let nodes;
    try {
      nodes = fam === 'brace' ? parseBrace(src, 0, src.length, cfg(lang))
        : fam === 'indent' ? parseIndent(src, lang)
        : fam === 'kwend' ? parseKw(src, lang)
        : fam === 'markup' ? parseMarkup(src, 0, src.length, 0, lang)
        : parseLines(src, lang);
    } catch (e) { nodes = parseLines(src, lang); }
    const walk = (list, parent, subLang) => list.forEach((n, i) => {
      n.parent = parent; n.index = i;
      const L = n.sub || subLang || lang;
      classify(n, src, n.tag != null || n.text ? lang : L);
      if (n.body) walk(n.body, n, n.sub || (n.tag != null ? null : subLang));
    });
    walk(nodes, null, null);
    return nodes;
  }
  const indentOf = (src, n) => { const ls = src.lastIndexOf('\n', n.s - 1) + 1; const pre = src.slice(ls, n.s); return /^[ \t]*$/.test(pre) ? pre : (/^[ \t]*/.exec(pre) || [''])[0]; };
  function unit(src, lang) {
    const m = /\n( +|\t)\S/.exec(src);
    if (m) { if (m[1] === '\t') return '\t'; const all = [...src.matchAll(/\n( +)\S/g)].map(x => x[1].length).filter(Boolean); const g = Math.min(...all); return ' '.repeat(g >= 2 && g <= 8 ? g : (lang === 'python' ? 4 : 2)); }
    return lang === 'python' || lang === 'java' || lang === 'csharp' || lang === 'c' || lang === 'cpp' || lang === 'rust' || lang === 'php' ? '    ' : lang === 'go' ? '\t' : '  ';
  }
  return { parse, family, indentOf, unit, flat: list => { const out = []; const go = l => l.forEach(n => { out.push(n); if (n.body) go(n.body); }); go(list); return out; } };
})();
if (typeof module !== 'undefined') module.exports = GraphParse;
