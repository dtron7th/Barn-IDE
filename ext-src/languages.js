/* VS Code ships its languages as built-in extensions, and some extensions read comment styles and brackets
   from them. This is the same information for the languages Barn IDE knows. */
const C = ['//', ['/*', '*/']], H = ['#', null], X = [null, ['<!--', '-->']];
const LANGS = { javascript: C, javascriptreact: C, typescript: C, typescriptreact: C, java: C, c: C, cpp: C, csharp: C, go: C, rust: C, swift: C, kotlin: C, dart: C, php: C, scss: C, less: C, jsonc: C, json: C, groovy: C, 'objective-c': C, shaderlab: C, hlsl: C, scala: C, solidity: C, fsharp: ['//', ['(*', '*)']],
  css: [null, ['/*', '*/']], html: X, xml: X, markdown: X, vue: X, svelte: X, handlebars: [null, ['{{!--', '--}}']], python: ['#', ['"""', '"""']], ruby: ['#', ['=begin', '=end']], shell: H, shellscript: H, yaml: H, dockerfile: H, makefile: H, perl: H, r: H, elixir: H, graphql: H, julia: ['#', ['#=', '=#']], powershell: ['#', ['<#', '#>']], coffeescript: ['#', ['###', '###']], pug: ['//-', null],
  sql: ['--', ['/*', '*/']], mysql: ['--', ['/*', '*/']], pgsql: ['--', ['/*', '*/']], lua: ['--', ['--[[', ']]']], ini: [';', null], bat: ['REM', null], vb: ["'", null], clojure: [';;', null], pascal: ['//', ['{', '}']], twig: [null, ['{#', '#}']], razor: [null, ['@*', '*@']] };
const pairs = [['{', '}'], ['[', ']'], ['(', ')']];
export const builtinLanguages = {
  pkg: { name: 'languages', publisher: 'vscode', version: '1.0.0', displayName: 'Built-in languages', contributes: { languages: Object.keys(LANGS).map(id => ({ id, configuration: `./${id}.json` })) } },
  files: Object.entries(LANGS).map(([id, [line, block]]) => [`${id}.json`, JSON.stringify({ comments: { ...(line && { lineComment: line }), ...(block && { blockComment: block }) }, brackets: pairs, autoClosingPairs: pairs, surroundingPairs: pairs })])
};
