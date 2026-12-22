/* Barn IDE extension host — the parts of Node.js that VS Code extensions expect, for a browser worker.
   Files are a virtual disk: /extensions/<id> (the extension's own package), /workspace (the open project), /tmp and /home. */
import { Buffer } from 'buffer';
import EventEmitter from 'events';
import path from 'path-browserify';
import util from 'util';
import stream from 'stream-browserify';
import * as cryptoB from 'crypto-browserify';
import urlB from 'url/';
import querystring from 'querystring-es3';
import assert from 'assert/';
import * as stringDecoder from 'string_decoder';
import zlib from 'browserify-zlib';

const G = globalThis;
const enc = new TextEncoder(), dec = new TextDecoder();
export { Buffer, EventEmitter, path, stream };

/* ---------- virtual disk ---------- */
export class Disk {
  constructor() { this.f = new Map(); this.kids = new Map([['/', new Set()]]); this.m = new Map(); this.onWrite = null; }
  norm(p) {
    if (p && typeof p === 'object' && !(p instanceof Uint8Array)) p = p.pathname !== undefined ? decodeURIComponent(p.pathname) : p.path;
    p = String(p); if (p.startsWith('file://')) p = decodeURIComponent(p.slice(7));
    p = path.resolve('/workspace', p); return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
  }
  dir(p) { if (this.kids.has(p)) return; this.kids.set(p, new Set()); const d = path.dirname(p); this.dir(d); this.kids.get(d).add(path.basename(p)); }
  put(p, data) { this.f.set(p, data); this.m.set(p, Date.now()); const d = path.dirname(p); this.dir(d); this.kids.get(d).add(path.basename(p)); }
  drop(p) {
    if (this.kids.has(p)) { for (const k of [...this.kids.get(p)]) this.drop(p + '/' + k); this.kids.delete(p); }
    this.f.delete(p); this.m.delete(p); this.kids.get(path.dirname(p))?.delete(path.basename(p));
  }
  isFile(p) { return this.f.has(p); }
  isDir(p) { return this.kids.has(p); }
  text(p) { const d = this.f.get(p); return typeof d === 'string' ? d : dec.decode(d); }
  bytes(p) { const d = this.f.get(p); return typeof d === 'string' ? enc.encode(d) : d; }
}
const err = (code, call, p, msg) => Object.assign(new Error(`${code}: ${msg}, ${call}${p ? ` '${p}'` : ''}`), { code, syscall: call, path: p, errno: -2 });
const nope = (call, p) => err('ENOENT', call, p, 'no such file or directory');

export function makeFs(disk) {
  const stat = (p, call = 'stat') => {
    p = disk.norm(p); const isF = disk.isFile(p), isD = disk.isDir(p);
    if (!isF && !isD) throw nope(call, p);
    const t = disk.m.get(p) || 0, d = new Date(t), size = isF ? disk.bytes(p).length : 0;
    return { size, mode: isF ? 0o100644 : 0o40755, mtimeMs: t, ctimeMs: t, atimeMs: t, birthtimeMs: t, mtime: d, ctime: d, atime: d, birthtime: d, ino: 0, dev: 0, uid: 0, gid: 0, nlink: 1,
      isFile: () => isF, isDirectory: () => isD && !isF, isSymbolicLink: () => false, isFIFO: () => false, isSocket: () => false, isBlockDevice: () => false, isCharacterDevice: () => false };
  };
  const encOf = o => typeof o === 'string' ? o : o && o.encoding;
  const changed = (op, p, d) => disk.onWrite && disk.onWrite(op, p, d);
  const write = (p, d) => { if (typeof d !== 'string') { d = new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d); } disk.put(p, d); changed('write', p, d); };
  const fds = new Map(); let nfd = 10;
  const sync = {
    readFile(p, o) { p = disk.norm(p); if (!disk.isFile(p)) throw disk.isDir(p) ? err('EISDIR', 'read', p, 'illegal operation on a directory') : nope('open', p); const e = encOf(o); return e && e !== 'buffer' ? (/^utf-?8$/i.test(e) ? disk.text(p) : Buffer.from(disk.bytes(p)).toString(e)) : Buffer.from(disk.bytes(p)); },
    writeFile(p, d, o) { p = disk.norm(p); if (!disk.isDir(path.dirname(p))) throw nope('open', p); write(p, typeof d === 'string' && encOf(o) && !/^utf-?8$/i.test(encOf(o)) ? Buffer.from(d, encOf(o)) : typeof d === 'string' || ArrayBuffer.isView(d) ? d : String(d)); },
    appendFile(p, d) { p = disk.norm(p); write(p, disk.isFile(p) ? Buffer.concat([Buffer.from(disk.bytes(p)), Buffer.from(d)]) : d); },
    readdir(p, o) {
      p = disk.norm(p); if (!disk.isDir(p)) throw nope('scandir', p);
      const list = [...disk.kids.get(p)].sort(); if (!o || !o.withFileTypes) return list;
      return list.map(name => { const q = path.join(p, name), f = disk.isFile(q); return { name, parentPath: p, path: p, isFile: () => f, isDirectory: () => !f, isSymbolicLink: () => false }; });
    },
    mkdir(p, o) { p = disk.norm(p); if (disk.isDir(p) && !(o && o.recursive)) throw err('EEXIST', 'mkdir', p, 'file already exists'); disk.dir(p); if (p.startsWith('/workspace/')) changed('mkdir', p); },
    mkdtemp(p) { const q = disk.norm(p) + Math.random().toString(36).slice(2, 8); disk.dir(q); return q; },
    unlink(p) { p = disk.norm(p); if (!disk.isFile(p)) throw nope('unlink', p); disk.drop(p); changed('delete', p); },
    rmdir(p) { p = disk.norm(p); if (!disk.isDir(p)) throw nope('rmdir', p); disk.drop(p); changed('delete', p); },
    rm(p, o) { p = disk.norm(p); if (!disk.isFile(p) && !disk.isDir(p)) { if (o && o.force) return; throw nope('rm', p); } disk.drop(p); changed('delete', p); },
    rename(a, b) { a = disk.norm(a); b = disk.norm(b); if (disk.isFile(a)) { const d = disk.f.get(a); disk.drop(a); disk.put(b, d); changed('rename', a, b); } else if (disk.isDir(a)) { for (const [p, d] of [...disk.f]) if (p.startsWith(a + '/')) disk.put(b + p.slice(a.length), d); disk.drop(a); changed('rename', a, b); } else throw nope('rename', a); },
    copyFile(a, b) { a = disk.norm(a); if (!disk.isFile(a)) throw nope('copyfile', a); write(disk.norm(b), disk.f.get(a)); },
    stat: p => stat(p), lstat: p => stat(p, 'lstat'),
    access(p) { stat(p, 'access'); }, realpath: p => { stat(p, 'realpath'); return disk.norm(p); }, readlink(p) { throw err('EINVAL', 'readlink', p, 'invalid argument'); },
    chmod() {}, utimes() {}, chown() {},
    open(p, fl = 'r') { p = disk.norm(p); if (/r/.test(fl) && !disk.isFile(p)) throw nope('open', p); if (/w/.test(fl)) write(p, ''); const n = ++nfd; fds.set(n, { p, pos: 0 }); return n; },
    close(fd) { fds.delete(fd); }, fstat: fd => stat(fds.get(fd).p),
    read(fd, buf, off, len, pos) { const h = fds.get(fd), d = disk.bytes(h.p), s = pos ?? h.pos, part = d.subarray(s, s + len); buf.set(part, off); if (pos == null) h.pos += part.length; return part.length; },
    write(fd, d) { const h = fds.get(fd); sync.appendFile(h.p, d); return d.length; }
  };
  const fs = { constants: { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 }, promises: { constants: { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 } }, F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 };
  for (const [k, fn] of Object.entries(sync)) {
    fs[k + 'Sync'] = fn;
    fs.promises[k] = async (...a) => fn(...a);
    fs[k] = (...a) => { const cb = typeof a.at(-1) === 'function' ? a.pop() : () => {}; let r, e = null; try { r = fn(...a); } catch (x) { e = x; } queueMicrotask(() => e ? cb(e) : k === 'read' ? cb(null, r, a[1]) : cb(null, r)); };
  }
  fs.realpath.native = fs.realpath; fs.realpathSync.native = fs.realpathSync;
  fs.existsSync = p => { try { p = disk.norm(p); return disk.isFile(p) || disk.isDir(p); } catch { return false; } };
  fs.exists = (p, cb) => queueMicrotask(() => cb(fs.existsSync(p)));
  fs[util.promisify.custom] = undefined;
  fs.createReadStream = (p, o) => { const s = new stream.PassThrough(); queueMicrotask(() => { try { const b = fs.readFileSync(p); if (encOf(o)) s.setEncoding(encOf(o)); s.emit('open', 1); s.end(b.subarray(o?.start || 0, o?.end != null ? o.end + 1 : undefined)); } catch (e) { s.emit('error', e); } }); return s; };
  fs.createWriteStream = p => { const parts = []; const s = new stream.Writable({ write(c, e, cb) { parts.push(Buffer.from(c)); cb(); }, final(cb) { try { fs.writeFileSync(p, Buffer.concat(parts)); cb(); } catch (e) { cb(e); } } }); s.path = p; return s; };
  const watcher = () => Object.assign(new EventEmitter(), { close() {}, ref() {}, unref() {} });
  fs.watch = watcher; fs.watchFile = () => {}; fs.unwatchFile = () => {};
  fs.promises.open = async (p, f) => { const fd = fs.openSync(p, f); return { fd, close: async () => fs.closeSync(fd), readFile: async o => fs.readFileSync(p, o), writeFile: async d => fs.writeFileSync(p, d), stat: async () => fs.statSync(p), read: async (b, o, l, s) => ({ bytesRead: fs.readSync(fd, b, o, l, s), buffer: b }) }; };
  fs.Stats = class {}; fs.Dirent = class {}; fs.ReadStream = stream.Readable; fs.WriteStream = stream.Writable;
  return fs;
}

/* ---------- http(s) on top of fetch ---------- */
function makeHttp(proto) {
  class ClientRequest extends stream.Writable {
    constructor(o, cb) { super(); this.o = o; this.h = {}; this.parts = []; for (const [k, v] of Object.entries(o.headers || {})) this.setHeader(k, v); if (cb) this.once('response', cb); this.ac = new AbortController(); }
    setHeader(k, v) { this.h[k.toLowerCase()] = v; return this; } getHeader(k) { return this.h[k.toLowerCase()]; } removeHeader(k) { delete this.h[k.toLowerCase()]; } getHeaders() { return this.h; } hasHeader(k) { return k.toLowerCase() in this.h; }
    setTimeout(ms, cb) { if (cb) this.once('timeout', cb); return this; } setNoDelay() {} setSocketKeepAlive() {} flushHeaders() {}
    abort() { this.ac.abort(); this.aborted = true; } destroy(e) { this.ac.abort(); return super.destroy(e); }
    _write(c, e, cb) { this.parts.push(Buffer.from(c, e)); cb(); }
    _final(cb) { cb(); this.go(); }
    async go() {
      const o = this.o, url = o.href || `${o.protocol || proto}//${o.hostname || (o.host || 'localhost').replace(/:\d+$/, '')}${o.port ? ':' + o.port : ''}${o.path || '/'}`;
      const headers = {}; for (const [k, v] of Object.entries(this.h)) if (!/^(host|connection|content-length|user-agent|accept-encoding|transfer-encoding|origin|cookie)$/.test(k)) headers[k] = String(v);
      const method = (o.method || 'GET').toUpperCase();
      try {
        const r = await fetch(url, { method, headers, body: /^(GET|HEAD)$/.test(method) ? undefined : Buffer.concat(this.parts), signal: this.ac.signal });
        const res = new stream.PassThrough(); res.statusCode = r.status; res.statusMessage = r.statusText; res.headers = Object.fromEntries(r.headers); delete res.headers['content-encoding']; res.rawHeaders = Object.entries(res.headers).flat(); res.httpVersion = '1.1'; res.req = this; res.url = r.url; res.socket = { destroy() {}, encrypted: true };
        this.res = res; this.emit('response', res);
        const rd = r.body?.getReader(); if (rd) for (;;) { const { done, value } = await rd.read(); if (done) break; res.write(Buffer.from(value)); }
        res.complete = true; res.end();
      } catch (e) { this.emit('error', Object.assign(new Error(`Could not reach ${url} (${e.message})`), { code: 'ECONNREFUSED' })); }
    }
  }
  const request = (a, b, c) => {
    let o = {}, cb = [a, b, c].find(x => typeof x === 'function');
    if (typeof a === 'string' || a instanceof URL) { const u = new URL(a); o = { protocol: u.protocol, hostname: u.hostname, port: u.port, path: u.pathname + u.search }; if (b && typeof b === 'object') Object.assign(o, b); } else o = { ...a };
    return new ClientRequest(o, cb);
  };
  class Agent { constructor(o) { this.options = o || {}; } destroy() {} }
  /* A web page can't open a network port, so servers fail the way they do when a port isn't allowed. */
  class Server extends EventEmitter { listen() { queueMicrotask(() => this.emit('error', Object.assign(new Error('EACCES: Barn IDE can\'t open network ports on this device'), { code: 'EACCES', syscall: 'listen' }))); return this; } close(cb) { cb && queueMicrotask(cb); return this; } address() { return null; } setTimeout() {} unref() { return this; } ref() { return this; } }
  return { request, get: (...a) => { const r = request(...a); r.end(); return r; }, Agent, globalAgent: new Agent(), Server, createServer: () => new Server(), ClientRequest, IncomingMessage: stream.Readable, ServerResponse: stream.Writable, METHODS: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'], STATUS_CODES: { 200: 'OK', 404: 'Not Found', 500: 'Internal Server Error' } };
}

/* ---------- process, modules ---------- */
export function makeNode({ disk, env = {}, argv = [], cwd = '/workspace', stdout, stderr, spawnWorker, onExit }) {
  const fs = makeFs(disk);
  ['/tmp', '/home/barn', '/workspace', '/extensions'].forEach(d => disk.dir(d));
  const t0 = performance.now();
  const sink = f => { const s = new stream.Writable({ write(c, e, cb) { try { f(dec.decode(typeof c === 'string' ? enc.encode(c) : c)); } catch {} cb(); }, decodeStrings: false }); s.isTTY = false; s.fd = 1; s.columns = 80; return s; };
  const process = Object.assign(new EventEmitter(), {
    title: 'node', platform: 'linux', arch: 'x64', pid: 1000 + Math.floor(Math.random() * 9000), ppid: 1, execPath: '/usr/bin/node', execArgv: [], exitCode: undefined,
    version: 'v20.18.0', versions: { node: '20.18.0', v8: '11.3', modules: '115', uv: '1.46.0' }, release: { name: 'node' }, config: { variables: {} }, features: {},
    env: { HOME: '/home/barn', PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', SHELL: '/bin/sh', USER: 'barn', TMPDIR: '/tmp', NODE_ENV: 'production', VSCODE_NLS_CONFIG: '{"locale":"en","availableLanguages":{}}', ...env },
    argv: ['/usr/bin/node', ...argv], cwd: () => cwd, chdir: d => { cwd = d; }, umask: () => 0o22, uptime: () => (performance.now() - t0) / 1000, getuid: () => 1000, getgid: () => 1000, geteuid: () => 1000,
    nextTick: (f, ...a) => queueMicrotask(() => f(...a)), memoryUsage: Object.assign(() => ({ rss: 1e8, heapTotal: 6e7, heapUsed: 4e7, external: 1e6, arrayBuffers: 0 }), { rss: () => 1e8 }), cpuUsage: () => ({ user: 0, system: 0 }),
    hrtime: Object.assign(p => { const t = performance.now(), s = Math.floor(t / 1000), n = Math.floor((t % 1000) * 1e6); return p ? [s - p[0] - (n < p[1] ? 1 : 0), (n - p[1] + 1e9) % 1e9] : [s, n]; }, { bigint: () => BigInt(Math.floor(performance.now() * 1e6)) }),
    exit: c => { process.emit('exit', c || 0); onExit && onExit(c || 0); }, abort() {}, kill() { return true; }, emitWarning: w => console.warn(w), binding() { throw new Error('process.binding is not available'); }, stdout: sink(stdout), stderr: sink(stderr), stdin: Object.assign(new stream.PassThrough(), { isTTY: false, fd: 0 })
  });
  const os = { EOL: '\n', platform: () => 'linux', type: () => 'Linux', arch: () => 'x64', release: () => '5.15.0', version: () => 'Barn IDE', hostname: () => 'barn-ide', homedir: () => '/home/barn', tmpdir: () => '/tmp', endianness: () => 'LE', cpus: () => Array.from({ length: G.navigator?.hardwareConcurrency || 4 }, () => ({ model: 'cpu', speed: 0, times: {} })), availableParallelism: () => G.navigator?.hardwareConcurrency || 4, totalmem: () => 4e9, freemem: () => 2e9, uptime: () => 1000, loadavg: () => [0, 0, 0], networkInterfaces: () => ({}), userInfo: () => ({ username: 'barn', uid: 1000, gid: 1000, homedir: '/home/barn', shell: '/bin/sh' }), machine: () => 'x86_64', constants: { signals: { SIGINT: 2, SIGTERM: 15, SIGKILL: 9 }, errno: {} } };

  /* child processes: a Node.js script runs in its own worker; other programs don't exist on this device */
  class Child extends EventEmitter {
    constructor() { super(); this.stdin = new stream.PassThrough(); this.stdout = new stream.PassThrough(); this.stderr = new stream.PassThrough(); this.stdio = [this.stdin, this.stdout, this.stderr]; this.connected = false; this.killed = false; this.exitCode = null; }
    kill() { this.w?.terminate(); this.killed = true; this.done(null, 'SIGTERM'); return true; }
    done(code, sig = null) { if (this.over) return; this.over = true; this.connected = false; this.exitCode = code; setTimeout(() => { this.stdout.end(); this.stderr.end(); this.emit('exit', code, sig); this.emit('close', code, sig); }, 0); }
    send(m, ...a) { this.w?.postMessage({ t: 'ipc', m }); const cb = a.find(x => typeof x === 'function'); cb && queueMicrotask(() => cb(null)); return true; }
    disconnect() { this.connected = false; } ref() {} unref() {}
  }
  const startNode = (file, args, o = {}, extra = {}) => {
    const c = new Child(), p = disk.norm(path.resolve(o.cwd ? String(o.cwd.fsPath || o.cwd) : cwd, String(file)));
    c.pid = 2000 + Math.floor(Math.random() * 7000); c.connected = true; c.spawnargs = args; c.spawnfile = file;
    c.w = spawnWorker({ file: p, args: args || [], cwd: o.cwd, env: { ...process.env, ...(o.env || {}) }, ...extra });
    c.w.onmessage = e => { const d = e.data; if (d.t === 'ipc') c.emit('message', d.m); else if (d.t === 'out') c.stdout.write(d.s); else if (d.t === 'err') c.stderr.write(d.s); else if (d.t === 'exit') { c.w.terminate(); c.done(d.code); } else if (d.t === 'fail') { c.stderr.write(d.s + '\n'); c.emit('workererror', new Error(d.s)); c.done(1); } };
    c.w.onerror = e => { c.stderr.write((e.message || 'worker error') + '\n'); };
    c.stdin.on('data', d => c.w.postMessage({ t: 'in', s: typeof d === 'string' ? d : dec.decode(d) }));
    queueMicrotask(() => c.emit('spawn'));
    return c;
  };
  const missing = f => err('ENOENT', 'spawn ' + f, f, `"${f}" isn't available: Barn IDE can only run JavaScript programs`);
  const spawn = (f, a, o) => {
    if (!Array.isArray(a)) { o = a; a = []; }
    if (/(^|\/)(node|electron|code)(\.exe)?$/i.test(f) || f === process.execPath) { const i = a.findIndex(x => !String(x).startsWith('-')); if (i >= 0) return startNode(a[i], a.slice(i + 1), o); }
    if (/\.c?js$/.test(f)) return startNode(f, a, o);
    const c = new Child(); setTimeout(() => { c.emit('error', missing(f)); c.done(-2); }, 0); return c;
  };
  const execFile = (f, a, o, cb) => { cb = [a, o, cb].find(x => typeof x === 'function'); const c = spawn(f, Array.isArray(a) ? a : [], o); let so = '', se = ''; c.stdout.on('data', d => so += d); c.stderr.on('data', d => se += d); let end = false; const fin = e => { if (!end) { end = true; cb && cb(e, so, se); } }; c.on('error', fin); c.on('close', code => fin(code ? Object.assign(new Error('Command failed: ' + f), { code }) : null)); return c; };
  const wrapP = fn => { fn[util.promisify.custom] = (...a) => new Promise((res, rej) => fn(...a, (e, stdout, stderr) => e ? rej(Object.assign(e, { stdout, stderr })) : res({ stdout, stderr }))); return fn; };
  const child_process = {
    ChildProcess: Child, spawn, fork: (f, a, o) => { if (!Array.isArray(a)) { o = a; a = []; } return startNode(f, a, o); },
    execFile: wrapP(execFile), exec: wrapP((c, o, cb) => execFile(String(c).trim().split(/\s+/)[0], String(c).trim().split(/\s+/).slice(1), typeof o === 'function' ? {} : o, cb || o)),
    spawnSync: f => ({ pid: 0, status: null, signal: null, error: missing(f), stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), output: [] }), execSync: c => { throw missing(String(c).split(' ')[0]); }, execFileSync: f => { throw missing(f); }
  };
  class NodeWorker extends EventEmitter {
    constructor(f, o = {}) { super(); const c = startNode(f instanceof URL ? f : String(f), o.argv || [], {}, { workerData: o.workerData ?? null, thread: true, code: o.eval ? String(f) : undefined }); this.c = c; c.on('message', m => this.emit('message', m)); c.on('workererror', e => this.emit('error', e)); c.on('exit', x => this.emit('exit', x || 0)); this.stdout = c.stdout; this.stderr = c.stderr; this.threadId = c.pid; queueMicrotask(() => this.emit('online')); }
    postMessage(m) { this.c.send(m); } async terminate() { this.c.kill(); return 0; } ref() {} unref() {}
  }

  const perf = { performance: G.performance, PerformanceObserver: class { observe() {} disconnect() {} } };
  class AsyncLocalStorage { run(v, f, ...a) { const o = this.v; this.v = v; try { return f(...a); } finally { this.v = o; } } getStore() { return this.v; } enterWith(v) { this.v = v; } exit(f) { return f(); } disable() {} }
  const utilX = Object.assign({}, util, { TextEncoder, TextDecoder, stripVTControlCharacters: s => s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, ''), isDeepStrictEqual: (a, b) => { try { assert.deepStrictEqual(a, b); return true; } catch { return false; } }, styleText: (f, t) => t, parseArgs: () => ({ values: {}, positionals: [] }) });
  utilX.types = Object.assign({}, util.types);
  const fileURLToPath = u => decodeURIComponent((typeof u === 'string' ? new URL(u) : u).pathname), pathToFileURL = p => new URL('file://' + String(p).split('/').map(encodeURIComponent).join('/'));
  const url = Object.assign({}, urlB, { URL, URLSearchParams, fileURLToPath, pathToFileURL });
  path.posix = path; path.win32 ||= path; path.toNamespacedPath ||= p => p;
  const crypto = Object.assign({}, cryptoB.default || cryptoB, { webcrypto: G.crypto, randomUUID: () => G.crypto.randomUUID ? G.crypto.randomUUID() : [...G.crypto.getRandomValues(new Uint8Array(16))].map((b, i) => ((i === 6 ? b & 15 | 64 : i === 8 ? b & 63 | 128 : b) + 256).toString(16).slice(1) + ([3, 5, 7, 9].includes(i) ? '-' : '')).join(''), randomInt: (a, b) => b === undefined ? Math.floor(Math.random() * a) : a + Math.floor(Math.random() * (b - a)), timingSafeEqual: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]), subtle: G.crypto?.subtle, getRandomValues: a => G.crypto.getRandomValues(a) });
  stream.promises = { pipeline: util.promisify(stream.pipeline), finished: util.promisify(stream.finished) };
  const net = { createServer: () => new (makeHttp('http:').Server)(), Server: makeHttp('http:').Server, Socket: class extends stream.Duplex { constructor() { super({ read() {}, write(c, e, cb) { cb(); } }); } connect() { queueMicrotask(() => this.emit('error', Object.assign(new Error('Network sockets are not available in Barn IDE'), { code: 'ECONNREFUSED' }))); return this; } setTimeout() { return this; } setNoDelay() { return this; } setKeepAlive() { return this; } ref() {} unref() {} }, isIP: s => /^\d+(\.\d+){3}$/.test(s) ? 4 : /:/.test(s) ? 6 : 0, isIPv4: s => /^\d+(\.\d+){3}$/.test(s), isIPv6: s => /:/.test(s) };
  net.connect = net.createConnection = () => new net.Socket().connect();
  EventEmitter.EventEmitter = EventEmitter; EventEmitter.once ||= (e, n) => new Promise((res, rej) => { e.once(n, (...a) => res(a)); if (n !== 'error') e.once('error', rej); }); EventEmitter.setMaxListeners ||= () => {}; EventEmitter.captureRejectionSymbol ||= Symbol('rejection');
  const timers = { setTimeout: G.setTimeout.bind(G), clearTimeout: G.clearTimeout.bind(G), setInterval: G.setInterval.bind(G), clearInterval: G.clearInterval.bind(G), setImmediate: (f, ...a) => G.setTimeout(f, 0, ...a), clearImmediate: G.clearTimeout.bind(G) };
  const readline = { createInterface: ({ input } = {}) => { const e = new EventEmitter(); let buf = ''; const q = []; input?.on('data', d => { buf += d; const l = buf.split(/\r?\n/); buf = l.pop(); l.forEach(x => e.emit('line', x)); }); input?.on('end', () => { if (buf) e.emit('line', buf); e.emit('close'); }); e.close = () => e.emit('close'); e.question = (x, cb) => {}; e[Symbol.asyncIterator] = async function* () { let wake, end = false; e.on('line', l => { q.push(l); wake?.(); }); e.on('close', () => { end = true; wake?.(); }); while (!end || q.length) { if (q.length) yield q.shift(); else await new Promise(r => wake = r); } }; return e; }, clearLine() {}, cursorTo() {} };
  const builtin = {
    fs, 'fs/promises': fs.promises, path, 'path/posix': path, 'path/win32': path, os, events: EventEmitter, util: utilX, 'util/types': utilX.types, stream, 'stream/promises': stream.promises, 'stream/web': { ReadableStream: G.ReadableStream, WritableStream: G.WritableStream, TransformStream: G.TransformStream }, buffer: { Buffer, Blob: G.Blob, kMaxLength: 2 ** 31 - 1, constants: { MAX_LENGTH: 2 ** 31 - 1, MAX_STRING_LENGTH: 2 ** 29 - 24 } }, crypto, url, querystring, assert, 'assert/strict': assert.strict || assert,
    string_decoder: stringDecoder, zlib, http: makeHttp('http:'), https: makeHttp('https:'), http2: { constants: {}, connect() { throw new Error('http2 is not available in Barn IDE'); } }, child_process, process, timers, 'timers/promises': { setTimeout: (ms, v) => new Promise(r => G.setTimeout(() => r(v), ms)), setImmediate: v => new Promise(r => G.setTimeout(() => r(v), 0)) }, perf_hooks: perf, async_hooks: { AsyncLocalStorage, AsyncResource: class { runInAsyncScope(f, t, ...a) { return f.apply(t, a); } emitDestroy() {} static bind(f) { return f; } }, createHook: () => ({ enable() {}, disable() {} }), executionAsyncId: () => 0, triggerAsyncId: () => 0 },
    net, tls: { connect: net.connect, createSecureContext: () => ({}), rootCertificates: [] }, dns: { lookup: (h, o, cb) => (cb || o)(null, '127.0.0.1', 4), promises: { lookup: async () => ({ address: '127.0.0.1', family: 4 }) } }, dgram: { createSocket: () => Object.assign(new EventEmitter(), { bind() {}, send() {}, close() {}, unref() {} }) }, tty: { isatty: () => false, ReadStream: stream.Readable, WriteStream: stream.Writable }, readline, 'readline/promises': readline,
    module: null, vm: { runInThisContext: c => (0, eval)(c), runInNewContext: (c, ctx = {}) => new Function(...Object.keys(ctx), 'return (0,eval)(' + JSON.stringify(c) + ')')(...Object.values(ctx)), createContext: c => c || {}, isContext: () => true, Script: class { constructor(c) { this.c = c; } runInThisContext() { return (0, eval)(this.c); } runInContext() { return (0, eval)(this.c); } runInNewContext() { return (0, eval)(this.c); } } },
    v8: { getHeapStatistics: () => ({ heap_size_limit: 2e9, used_heap_size: 5e7, total_heap_size: 1e8 }), setFlagsFromString() {}, serialize: v => Buffer.from(JSON.stringify(v)), deserialize: b => JSON.parse(String(b)) }, constants: {}, punycode: { toASCII: s => s, toUnicode: s => s }, cluster: { isMaster: true, isPrimary: true }, inspector: { url: () => undefined, open() {}, close() {}, Session: class { connect() {} post() {} disconnect() {} } }, diagnostics_channel: { channel: () => ({ hasSubscribers: false, publish() {}, subscribe() {} }), tracingChannel: () => ({ traceSync: (f, c, t, ...a) => f.apply(t, a) }) },
    worker_threads: { Worker: NodeWorker, isMainThread: true, parentPort: null, workerData: null, threadId: 0, MessageChannel: G.MessageChannel, MessagePort: G.MessagePort, SHARE_ENV: Symbol('share') }, repl: {}, domain: {}, 'node:test': {}
  };

  /* ---------- require ---------- */
  const cache = Object.create(null), hooks = {};
  const pkgCache = new Map();
  const readPkg = d => { if (!pkgCache.has(d)) { let v = null; if (disk.isFile(d + '/package.json')) try { v = JSON.parse(disk.text(d + '/package.json')); } catch {} pkgCache.set(d, v); } return pkgCache.get(d); };
  const asFile = p => { if (disk.isFile(p)) return p; for (const e of ['.js', '.cjs', '.json', '.mjs', '.node']) if (disk.isFile(p + e)) return p + e; return null; };
  const asDir = p => { if (!disk.isDir(p)) return null; const m = readPkg(p)?.main; if (m) { const q = path.resolve(p, m), r = asFile(q) || asFile(q + '/index'); if (r) return r; } return asFile(p + '/index'); };
  const exportsOf = (x, sub) => {
    const pick = v => { if (typeof v === 'string') return v; if (Array.isArray(v)) { for (const i of v) { const r = pick(i); if (r) return r; } return null; } if (v && typeof v === 'object') for (const k of Object.keys(v)) if (['node', 'require', 'default', 'module-sync'].includes(k)) { const r = pick(v[k]); if (r) return r; } return null; };
    if (typeof x === 'string' || Array.isArray(x) || !Object.keys(x)[0]?.startsWith('.')) return sub === '.' ? pick(x) : null;
    if (x[sub] !== undefined) return pick(x[sub]);
    for (const k of Object.keys(x)) if (k.includes('*')) { const [a, b] = k.split('*'); if (sub.startsWith(a) && sub.endsWith(b)) { const r = pick(x[k]); if (r) return r.replaceAll('*', sub.slice(a.length, sub.length - b.length)); } }
    return null;
  };
  function resolve(id, from) {
    const bare = id.replace(/^node:/, '');
    if (bare in builtin && !id.startsWith('.')) return bare;
    if (/^(\.{0,2}\/|\.{1,2}$)/.test(id)) { const p = path.resolve(from, id), r = asFile(p) || asDir(p); if (r) return r; }
    else {
      const parts = id.split('/'), name = id[0] === '@' ? parts.splice(0, 2).join('/') : parts.shift(), sub = parts.join('/');
      for (let d = from; ; d = path.dirname(d)) {
        const root = path.join(d, 'node_modules', name);
        if (disk.isDir(root)) {
          const x = readPkg(root)?.exports;
          if (x) { const t = exportsOf(x, sub ? './' + sub : '.'); if (t) { const r = asFile(path.join(root, t)); if (r) return r; } }
          const r = sub ? asFile(path.join(root, sub)) || asDir(path.join(root, sub)) : asDir(root); if (r) return r;
        }
        if (d === '/') break;
      }
    }
    throw Object.assign(new Error(`Cannot find module '${id}'`), { code: 'MODULE_NOT_FOUND' });
  }
  const isEsm = p => /\.mjs$/.test(p) || (/\.js$/.test(p) && (() => { for (let d = path.dirname(p); d !== '/'; d = path.dirname(d)) { const k = readPkg(d); if (k) return k.type === 'module'; } return false; })());
  function load(p, parent) {
    if (hooks[p]) return hooks[p];
    if (p in builtin && !p.startsWith('/')) return builtin[p];
    if (cache[p]) return cache[p].exports;
    const m = { id: p, filename: p, path: path.dirname(p), exports: {}, loaded: false, children: [], parent, paths: [] };
    cache[p] = m;
    if (p.endsWith('.json')) { m.exports = JSON.parse(disk.text(p).replace(/^\uFEFF/, '')); m.loaded = true; return m.exports; }
    if (p.endsWith('.node')) { delete cache[p]; throw new Error(`${path.basename(p)} is a compiled (native) module, which can't run on this device`); }
    try { run(m, disk.text(p), p); } catch (e) { delete cache[p]; throw e; }
    m.loaded = true; return m.exports;
  }
  function run(m, src, p) {
    const dir = path.dirname(p), req = makeRequire(dir, m); m.require = req;
    src = src.replace(/^\uFEFF/, '').replace(/^#!.*/, '');
    if (isEsm(p) && /^\s*(import|export)[\s{*]/m.test(src)) throw new Error(`${path.basename(p)} is an ES module, which Barn IDE can't load yet`);
    /* import() of the extension's own files and Node modules goes through require */
    src = src.replace(/(?<![\w$.])import\(/g, '__barnImport(');
    const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', '__barnImport', src + `\n//# sourceURL=${p}`);
    fn.call(m.exports, m.exports, req, m, p, dir, async id => { const e = req(String(id).startsWith('file://') ? fileURLToPath(String(id)) : id); return e && e.__esModule ? e : Object.assign({ default: e }, e && typeof e === 'object' ? e : {}); });
  }
  function makeRequire(dir, m) {
    const req = id => { if (id in hooks) return hooks[id]; return load(resolve(String(id), dir), m); };
    req.resolve = Object.assign(id => resolve(id, dir), { paths: () => [] }); req.cache = cache; req.main = m; req.extensions = { '.js': null, '.json': null, '.node': null };
    return req;
  }
  const createRequire = f => makeRequire(path.dirname(String(f).startsWith('file:') ? fileURLToPath(String(f)) : String(f)));
  function Module() {} Object.assign(Module, { createRequire, builtinModules: Object.keys(builtin), _cache: cache, _load: id => hooks[id] || load(resolve(id, '/')), _resolveFilename: (id, p) => resolve(id, p?.path || '/'), _extensions: {}, isBuiltin: id => id.replace(/^node:/, '') in builtin, Module, wrap: s => s });
  builtin.module = Module;

  /* globals */
  const set = (k, v) => { try { Object.defineProperty(G, k, { value: v, writable: true, configurable: true }); } catch {} };
  set('process', process); set('Buffer', Buffer); set('global', G); set('setImmediate', timers.setImmediate); set('clearImmediate', timers.clearImmediate);
  for (const k of ['ref', 'unref']) Object.defineProperty(Number.prototype, k, { value() { return this.valueOf(); }, configurable: true, writable: true }); // timers are numbers here
  Object.defineProperty(Number.prototype, 'hasRef', { value: () => true, configurable: true, writable: true });
  return { process, builtin, hooks, load, resolve, run, createRequire, fs };
}
