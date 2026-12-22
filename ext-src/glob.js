/* VS Code glob patterns → RegExp ({a,b}, **, *, ?, [..]) */
export function globRe(g) {
  let r = '', depth = 0; g = String(g).replace(/^\.?\//, '');
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') { if (g[i + 1] === '*') { if (g[i + 2] === '/') { r += '(?:.*/)?'; i += 2; } else { r += '.*'; i++; } } else r += '[^/]*'; }
    else if (c === '?') r += '[^/]'; else if (c === '{') { r += '(?:'; depth++; } else if (c === '}' && depth) { r += ')'; depth--; } else if (c === ',' && depth) r += '|';
    else if (c === '[') { const j = g.indexOf(']', i); if (j > i) { r += '[' + g.slice(i + 1, j).replace(/^!/, '^') + ']'; i = j; } else r += '\\['; }
    else r += c.replace(/[.+^$()|\]\\]/g, '\\$&');
  }
  return new RegExp('^' + r + ')'.repeat(depth) + '$');
}
