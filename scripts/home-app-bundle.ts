import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import process from 'node:process'
import { renderWebviewEntry } from '@stacksjs/desktop-build'

export const HOME_APP_VERSION = '0.3.3'
export const HOME_APP_TAG = `home-app-v${HOME_APP_VERSION}`
export const HOME_APP_REPO = 'home-lang/home'

export type HomeAppTarget = 'darwin-arm64' | 'linux-x64' | 'windows-x64'

export interface HomeAppAsset {
  readonly filename: string
  readonly url: string
  readonly sha256: string
}

const RELEASE_BASE = `https://github.com/${HOME_APP_REPO}/releases/download/${HOME_APP_TAG}`

export const HOME_APP_ASSETS: Record<HomeAppTarget, HomeAppAsset> = {
  'darwin-arm64': {
    filename: 'home-app-darwin-arm64',
    url: `${RELEASE_BASE}/home-app-darwin-arm64`,
    sha256: '97149908960d36c425d9f6ce355936db571dc93ece0636dfe44cc73535abd460',
  },
  'linux-x64': {
    filename: 'home-app-linux-x64',
    url: `${RELEASE_BASE}/home-app-linux-x64`,
    sha256: '86aa62c563fe9e230d496e58e6e7f16e2a9ea3abce82736715af57faf46d289c',
  },
  'windows-x64': {
    filename: 'home-app-windows-x64.exe',
    url: `${RELEASE_BASE}/home-app-windows-x64.exe`,
    sha256: '3702bc3d2d5875c7c0b079ff75589f94f913f49c9c7a16b1c17f461cc65b4b5c',
  },
}

const HOME_APP_TRAILER_MAGIC = Buffer.from('HOMEAPP1', 'ascii')
const TRAILER_SIZE = 20 // [u64 len][u32 crc32][8-byte magic]

const HOME_APP_BUILTIN_FILTER = /^(?:node:|bun$|bun:|fs$|fs\/promises$|path$|path\/posix$|path\/win32$|os$|process$|crypto$|child_process$|events$|url$|util$|util\/types$|stream$|stream\/consumers$|stream\/promises$|zlib$|tty$|readline$|buffer$|http$|https$|http2$|net$|tls$|dns$|dns\/promises$|dgram$|cluster$|assert$|assert\/strict$|querystring$|string_decoder$|timers$|timers\/promises$|async_hooks$|module$|perf_hooks$|worker_threads$|diagnostics_channel$|v8$|vm$|inspector$|punycode$|constants$)/

/**
 * Heavy server/cloud/payment/template-compiler packages that are transitively
 * referenced by Stacks framework barrels but never executed by the local
 * Postline desktop workspace (which serves prerendered views and SQLite data).
 */
const HOME_APP_PRUNED_PACKAGE_FILTER = /^(?:@stacksjs\/stx(?:\/.*)?|@stacksjs\/ts-cloud(?:\/.*)?|@stacksjs\/ts-validation(?:\/.*)?|@stacksjs\/ts-faker(?:\/.*)?|dynamodb-tooling(?:\/.*)?|@stacksjs\/search-engine(?:\/.*)?|@stacksjs\/notifications(?:\/.*)?|@stacksjs\/realtime(?:\/.*)?|stripe(?:\/.*)?|@stacksjs\/payments(?:\/.*)?|localtunnels(?:\/.*)?|ts-videos(?:\/.*)?|ts-syntax-highlighter(?:\/.*)?|@stacksjs\/bun-queue(?:\/.*)?|@stacksjs\/clapp(?:\/.*)?|@stacksjs\/mail(?:\/.*)?|@stacksjs\/debugbar(?:\/.*)?|@stacksjs\/ts-avif(?:\/.*)?|@stacksjs\/ts-heic(?:\/.*)?|@stacksjs\/ts-bmp(?:\/.*)?|@stacksjs\/ts-svg(?:\/.*)?)$/

/**
 * Relative imports inside `@stacksjs/storage` pointing to remote/cloud adapters
 * (S3, GCS, Azure, SFTP, TUS) that the local SQLite/filesystem desktop workspace
 * never executes.
 */
const HOME_APP_PRUNED_STORAGE_ADAPTER_FILTER = /(?:\.\/adapters\/(?:azure|gcs|s3|sftp)|\.\/drivers\/aws|\.\.?\/(?:azure-signing|s3-presigned-post|tus))(?:\.js)?$/

/**
 * Lightweight native-backed shims for heavy third-party packages whose desktop
 * usage is narrow (e.g. `hash-wasm` -> native `node:crypto`, `bunfig` -> default config).
 */
const HOME_APP_PACKAGE_SHIMS: Record<string, string> = {
  'hash-wasm': [
    'const { createHash } = globalThis.__zigjs_require("node:crypto");',
    'const digestHex = (alg) => async (data) => {',
    '  const input = typeof data === "string" ? data : Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(data));',
    '  return createHash(alg).update(input).digest("hex");',
    '};',
    'const makeHasher = (alg) => async () => {',
    '  let h = createHash(alg);',
    '  return {',
    '    init() { h = createHash(alg); return this; },',
    '    update(data) { h.update(typeof data === "string" ? data : Buffer.from(data instanceof Uint8Array ? data : new Uint8Array(data))); return this; },',
    '    digest(outputType) { return outputType === "binary" ? new Uint8Array(h.digest()) : h.digest("hex"); },',
    '  };',
    '};',
    'module.exports = {',
    '  md5: digestHex("md5"),',
    '  sha1: digestHex("sha1"),',
    '  sha256: digestHex("sha256"),',
    '  sha512: digestHex("sha512"),',
    '  createMD5: makeHasher("md5"),',
    '  createSHA1: makeHasher("sha1"),',
    '  createSHA256: makeHasher("sha256"),',
    '  createSHA512: makeHasher("sha512"),',
    '};',
  ].join('\n'),
  'bunfig': [
    'async function loadConfig(options) { return (options && options.defaultConfig) || {}; }',
    'module.exports = { loadConfig, config: loadConfig, default: { loadConfig, config: loadConfig } };',
  ].join('\n'),
}

const HOME_APP_PACKAGE_SHIM_FILTER = /^(?:hash-wasm|bunfig)$/

const PRUNED_MODULE_SHIM = [
  'const noop = () => {};',
  'const noopAsync = async () => ({});',
  'const proxy = new Proxy(function () { return {}; }, {',
  '  get(_t, prop) {',
  '    if (prop === "__esModule") return true;',
  '    if (prop === "default") return proxy;',
  '    if (prop === "then") return undefined;',
  '    return proxy;',
  '  },',
  '  apply() { return {}; },',
  '  construct() { return {}; },',
  '});',
  'module.exports = proxy;',
  'module.exports.default = proxy;',
  'module.exports.noop = noop;',
  'module.exports.noopAsync = noopAsync;',
].join('\n')

export const HOME_APP_SHIMS: Record<string, string> = {
  'bun': 'const b = globalThis.Bun || {}; module.exports = { ...b, default: b, RedisClient: class { constructor() { throw new Error("RedisClient not supported in desktop runtime"); } } };',
  'node:http2': 'module.exports = { constants: {}, connect: () => { throw new Error("http2 not supported"); }, createServer: () => { throw new Error("http2 not supported"); } };',
  'http2': 'module.exports = { constants: {}, connect: () => { throw new Error("http2 not supported"); }, createServer: () => { throw new Error("http2 not supported"); } };',
  'node:dgram': 'module.exports = { createSocket: () => { throw new Error("dgram not supported"); } };',
  'dgram': 'module.exports = { createSocket: () => { throw new Error("dgram not supported"); } };',
  'node:cluster': 'module.exports = { isPrimary: true, isMaster: true, isWorker: false, workers: {} };',
  'cluster': 'module.exports = { isPrimary: true, isMaster: true, isWorker: false, workers: {} };',
  'node:buffer': 'module.exports = { Buffer: globalThis.Buffer, default: { Buffer: globalThis.Buffer } };',
  'buffer': 'module.exports = { Buffer: globalThis.Buffer, default: { Buffer: globalThis.Buffer } };',
  'node:tty': 'module.exports = { isatty: () => false, ReadStream: class {}, WriteStream: class {} };',
  'tty': 'module.exports = { isatty: () => false, ReadStream: class {}, WriteStream: class {} };',
  'node:readline': 'const rl = { createInterface: () => ({ question: (_q, cb) => cb && cb(""), close() {}, on() { return this; }, once() { return this; } }), emitKeypressEvents() {}, cursorTo() {}, clearLine() {}, moveCursor() {}, clearScreenDown() {} }; module.exports = { ...rl, default: rl };',
  'readline': 'const rl = { createInterface: () => ({ question: (_q, cb) => cb && cb(""), close() {}, on() { return this; }, once() { return this; } }), emitKeypressEvents() {}, cursorTo() {}, clearLine() {}, moveCursor() {}, clearScreenDown() {} }; module.exports = { ...rl, default: rl };',
  'node:stream': 'const { EventEmitter } = globalThis.__zigjs_require("node:events"); class Stream extends EventEmitter {} module.exports = { Stream, Readable: Stream, Writable: Stream, Duplex: Stream, Transform: Stream, PassThrough: Stream, default: Stream };',
  'stream': 'const { EventEmitter } = globalThis.__zigjs_require("node:events"); class Stream extends EventEmitter {} module.exports = { Stream, Readable: Stream, Writable: Stream, Duplex: Stream, Transform: Stream, PassThrough: Stream, default: Stream };',
  'node:stream/promises': 'module.exports = { finished: async () => {}, pipeline: async () => {} };',
  'stream/promises': 'module.exports = { finished: async () => {}, pipeline: async () => {} };',
  'node:dns': [
    'const { isIP } = globalThis.__zigjs_require("node:net");',
    'async function lookup(host, opts) {',
    '  const all = Boolean(opts && typeof opts === "object" && opts.all);',
    '  const clean = String(host || "").replace(/^\\[|\\]$/g, "");',
    '  const ipVer = isIP(clean);',
    '  if (ipVer) return all ? [{ address: clean, family: ipVer }] : { address: clean, family: ipVer };',
    '  if (clean.toLowerCase() === "localhost") return all ? [{ address: "127.0.0.1", family: 4 }, { address: "::1", family: 6 }] : { address: "127.0.0.1", family: 4 };',
    '  const records = [];',
    '  const seen = new Set();',
    '  const push = (addr) => { const a = String(addr || "").trim(); const f = isIP(a); if (f && !seen.has(a)) { seen.add(a); records.push({ address: a, family: f }); } };',
    '  if (process.platform === "darwin") {',
    '    const r = Bun.spawnSync(["/usr/bin/dscacheutil", "-q", "host", "-a", "name", clean], { stdout: "pipe", stderr: "pipe" });',
    '    if (r.exitCode === 0) for (const line of r.stdout.toString().split("\\n")) { const m = /^ipv?[46]?_address:\\s*(\\S+)/.exec(line.trim()); if (m) push(m[1]); }',
    '  } else if (process.platform === "win32") {',
    '    const r = Bun.spawnSync(["powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "[System.Net.Dns]::GetHostAddresses($env:POSTLINE_DNS_HOST) | ForEach-Object { $_.IPAddressToString }"], { stdout: "pipe", stderr: "pipe", env: { ...process.env, POSTLINE_DNS_HOST: clean } });',
    '    if (r.exitCode === 0) for (const line of r.stdout.toString().split(/\\r?\\n/)) push(line);',
    '  } else {',
    '    const r = Bun.spawnSync(["getent", "ahosts", clean], { stdout: "pipe", stderr: "pipe" });',
    '    if (r.exitCode === 0) for (const line of r.stdout.toString().split("\\n")) push(line.trim().split(/\\s+/)[0]);',
    '  }',
    '  if (!records.length) { const e = new Error("getaddrinfo ENOTFOUND " + clean); e.code = "ENOTFOUND"; throw e; }',
    '  return all ? records : records[0];',
    '}',
    'const promises = { lookup, resolve4: async (h) => (await lookup(h, { all: true })).filter(r => r.family === 4).map(r => r.address), resolve6: async (h) => (await lookup(h, { all: true })).filter(r => r.family === 6).map(r => r.address) };',
    'module.exports = { lookup: (h, o, cb) => { const fn = typeof o === "function" ? o : cb; const opt = typeof o === "function" ? {} : o; lookup(h, opt).then(r => Array.isArray(r) ? fn(null, r) : fn(null, r.address, r.family), err => fn(err)); }, promises, default: { lookup, promises } };',
  ].join('\n'),
  'dns': 'module.exports = require("node:dns");',
  'node:dns/promises': 'module.exports = require("node:dns").promises;',
  'dns/promises': 'module.exports = require("node:dns").promises;',
  'node:perf_hooks': 'const p = globalThis.performance || { now: () => Date.now() }; module.exports = { performance: p, default: { performance: p } };',
  'perf_hooks': 'const p = globalThis.performance || { now: () => Date.now() }; module.exports = { performance: p, default: { performance: p } };',
  'node:worker_threads': 'module.exports = { isMainThread: true, parentPort: null, workerData: null, threadId: 0, Worker: class { constructor() { throw new Error("worker_threads not supported"); } } };',
  'worker_threads': 'module.exports = { isMainThread: true, parentPort: null, workerData: null, threadId: 0, Worker: class { constructor() { throw new Error("worker_threads not supported"); } } };',
  'node:diagnostics_channel': 'const ch = { subscribe() {}, unsubscribe() {}, publish() {}, hasSubscribers: false }; module.exports = { channel: () => ch, tracingChannel: () => ({ subscribe() {}, unsubscribe() {}, traceSync: (fn, _c, t, ...a) => fn.apply(t, a), tracePromise: (fn, _c, t, ...a) => fn.apply(t, a) }), default: { channel: () => ch } };',
  'diagnostics_channel': 'const ch = { subscribe() {}, unsubscribe() {}, publish() {}, hasSubscribers: false }; module.exports = { channel: () => ch, tracingChannel: () => ({ subscribe() {}, unsubscribe() {}, traceSync: (fn, _c, t, ...a) => fn.apply(t, a), tracePromise: (fn, _c, t, ...a) => fn.apply(t, a) }), default: { channel: () => ch } };',
  'node:v8': 'module.exports = { serialize: (v) => Buffer.from(JSON.stringify(v)), deserialize: (b) => JSON.parse(Buffer.from(b).toString("utf8")), getHeapStatistics: () => ({}) };',
  'v8': 'module.exports = { serialize: (v) => Buffer.from(JSON.stringify(v)), deserialize: (b) => JSON.parse(Buffer.from(b).toString("utf8")), getHeapStatistics: () => ({}) };',
  'node:vm': 'module.exports = { runInNewContext: () => undefined, runInThisContext: () => undefined, createContext: (x) => x || {} };',
  'vm': 'module.exports = { runInNewContext: () => undefined, runInThisContext: () => undefined, createContext: (x) => x || {} };',
  'node:inspector': 'module.exports = { url: () => undefined, open() {}, close() {}, Session: class {} };',
  'inspector': 'module.exports = { url: () => undefined, open() {}, close() {}, Session: class {} };',
}

const RUNTIME_PRELUDE = [
  'if(typeof globalThis.performance==="undefined")globalThis.performance={now:()=>Date.now()};',
  'if(!globalThis.process.stdin)globalThis.process.stdin={isTTY:false,on(){return this},once(){return this},off(){return this},removeListener(){return this},resume(){return this},pause(){return this},setRawMode(){return this}};',
  'if(globalThis.Bun&&!globalThis.Bun.stdout){const _so={_std:1},_se={_std:2},_bw=globalThis.Bun.write.bind(globalThis.Bun);globalThis.Bun.stdout=_so;globalThis.Bun.stderr=_se;globalThis.Bun.write=async(d,data)=>{if(d===_so||d===_se){const t=typeof data==="string"?data:new TextDecoder().decode(data instanceof Uint8Array?data:new Uint8Array(data));(d===_se?globalThis.process.stderr:globalThis.process.stdout).write(t);return t.length}return _bw(d,data)}};',
  'const _fsM=globalThis.__zigjs_require("node:fs");if(_fsM&&_fsM.realpathSync&&!_fsM.realpathSync.native)_fsM.realpathSync.native=_fsM.realpathSync;',
  'const _osM=globalThis.__zigjs_require("node:os");if(!_osM.networkInterfaces)_osM.networkInterfaces=()=>({});',
  'const _oST=globalThis.setTimeout,_oCT=globalThis.clearTimeout,_oSI=globalThis.setInterval,_oCI=globalThis.clearInterval;',
  'globalThis.clearTimeout=(t)=>_oCT(t&&typeof t==="object"&&"_id" in t?t._id:t);',
  'globalThis.clearInterval=(t)=>_oCI(t&&typeof t==="object"&&"_id" in t?t._id:t);',
  'globalThis.setTimeout=(f,d,...a)=>{const id=_oST(f,d,...a);if(id&&typeof id==="object"&&typeof id.unref==="function")return id;return{_id:id,[Symbol.toPrimitive](){return id},unref(){return this},ref(){return this}}};',
  'globalThis.setInterval=(f,d,...a)=>{const id=_oSI(f,d,...a);if(id&&typeof id==="object"&&typeof id.unref==="function")return id;return{_id:id,[Symbol.toPrimitive](){return id},unref(){return this},ref(){return this}}};',
  'if(typeof globalThis.URL!=="undefined"&&typeof globalThis.URL.canParse!=="function"){globalThis.URL.canParse=(u,b)=>{try{void new URL(u,b);return true}catch{return false}};globalThis.URL.parse=(u,b)=>{try{return new URL(u,b)}catch{return null}}}',
  'if(typeof globalThis.Intl==="undefined"){const _days=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];const _months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];globalThis.Intl={DateTimeFormat:class{constructor(_l,o){this.o=o||{}}format(d){const dt=d instanceof Date?d:new Date(d);return `${_months[dt.getUTCMonth()]} ${dt.getUTCDate()}, ${dt.getUTCFullYear()}`}formatToParts(d){const dt=d instanceof Date?d:new Date(d);return[{type:"year",value:String(dt.getUTCFullYear())},{type:"month",value:String(dt.getUTCMonth()+1).padStart(2,"0")},{type:"day",value:String(dt.getUTCDate()).padStart(2,"0")},{type:"hour",value:String(dt.getUTCHours()).padStart(2,"0")},{type:"minute",value:String(dt.getUTCMinutes()).padStart(2,"0")},{type:"second",value:String(dt.getUTCSeconds()).padStart(2,"0")},{type:"weekday",value:_days[dt.getUTCDay()]}]}resolvedOptions(){return{timeZone:"UTC",locale:"en-US"}}},NumberFormat:class{format(n){return String(n)}},Collator:class{compare(a,b){return a<b?-1:a>b?1:0}},Segmenter:class{segment(s){return Array.from(String(s)).map((segment,index)=>({segment,index,input:String(s)}))}}}}',
].join('\n')

export function sha256File(filePath: string): string {
  const hash = createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex')
}

function targetEnvKey(target: HomeAppTarget): string {
  return `HOME_APP_RUNTIME_${target.toUpperCase().replace(/-/g, '_')}`
}

/**
 * Resolve a slim `home-app` binary for the given target:
 * 1. Explicit env override (`HOME_APP_RUNTIME_<TARGET>`, `HOME_APP_RUNTIME`, `ZIG_JS_RUNTIME`)
 * 2. Cached release binary under `storage/framework/cache/home-app/<tag>/`
 * 3. Download from the pinned `home-lang/home` release and verify SHA-256
 */
export async function resolveHomeAppRuntime(
  target: HomeAppTarget,
  options: { root?: string, cacheDir?: string, verifyEnvHash?: boolean } = {},
): Promise<string> {
  const asset = HOME_APP_ASSETS[target]
  const envOverride = [
    process.env[targetEnvKey(target)],
    process.env.HOME_APP_RUNTIME,
    process.env.ZIG_JS_RUNTIME,
  ].find((candidate): candidate is string => Boolean(candidate && candidate.trim()))

  if (envOverride) {
    const resolved = path.resolve(envOverride.trim())
    if (!fs.existsSync(resolved))
      throw new Error(`Configured home-app runtime does not exist: ${resolved}`)
    if (options.verifyEnvHash) {
      const actual = sha256File(resolved)
      if (actual !== asset.sha256)
        throw new Error(`SHA-256 mismatch for ${resolved}: expected ${asset.sha256}, got ${actual}`)
    }
    return resolved
  }

  const root = options.root ?? process.cwd()
  const cacheDir = options.cacheDir ?? path.join(root, 'storage/framework/cache/home-app', HOME_APP_TAG)
  const cached = path.join(cacheDir, asset.filename)

  if (fs.existsSync(cached)) {
    const actual = sha256File(cached)
    if (actual === asset.sha256) {
      if (process.platform !== 'win32' && !cached.endsWith('.exe'))
        fs.chmodSync(cached, 0o755)
      return cached
    }
    fs.rmSync(cached, { force: true })
  }

  fs.mkdirSync(cacheDir, { recursive: true })
  const response = await fetch(asset.url, { redirect: 'follow' })
  if (!response.ok)
    throw new Error(`Could not download ${asset.url}: HTTP ${response.status}`)

  const bytes = Buffer.from(await response.arrayBuffer())
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== asset.sha256)
    throw new Error(`SHA-256 mismatch for ${asset.url}: expected ${asset.sha256}, got ${actual}`)

  const tmp = `${cached}.${process.pid}.tmp`
  fs.writeFileSync(tmp, bytes)
  if (process.platform !== 'win32' && !cached.endsWith('.exe'))
    fs.chmodSync(tmp, 0o755)
  fs.renameSync(tmp, cached)
  return cached
}

function resolveCanonicalPackageFile(pkgDir: string, subpath: string | undefined): string | undefined {
  const pkgJsonPath = path.join(pkgDir, 'package.json')
  if (!fs.existsSync(pkgJsonPath)) return undefined
  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {
    main?: string
    module?: string
    exports?: Record<string, string | { import?: string, default?: string }>
  }
  const key = subpath ? `./${subpath}` : '.'
  const pickTarget = (entry: string | { import?: string, default?: string } | undefined): string | undefined => {
    if (typeof entry === 'string') return entry
    if (entry && typeof entry === 'object') return entry.import ?? entry.default
    return undefined
  }
  let target = pickTarget(pkg.exports?.[key])
  if (!target && subpath && pkg.exports?.['./*']) {
    const pattern = pickTarget(pkg.exports['./*'])
    if (pattern) target = pattern.replace('*', subpath)
  }
  if (!target && !subpath) target = pkg.module ?? pkg.main
  if (!target) return undefined
  const resolved = path.join(pkgDir, target)
  return fs.existsSync(resolved) ? resolved : undefined
}

/**
 * Bundle a TypeScript/JS desktop entrypoint into a single minified JS bundle
 * ready to execute under `home-app` on macOS, Linux, or Windows.
 */
export async function bundleForHomeApp(
  entrypoint: string,
  virtualOutfile: string,
  options: { minify?: boolean, shims?: Record<string, string>, root?: string } = {},
): Promise<string> {
  const shims = { ...HOME_APP_SHIMS, ...options.shims }
  const root = options.root ?? process.cwd()
  const canonicalPackages: Array<{ name: string, dir: string }> = [
    {
      name: 'ts-images',
      candidates: [
        path.join(root, 'node_modules/ts-images'),
        path.join(root, 'node_modules/@stacksjs/image/node_modules/ts-images'),
      ],
    },
    {
      name: 'bun-query-builder',
      candidates: [
        path.join(root, 'node_modules/bun-query-builder'),
        path.join(root, 'node_modules/@stacksjs/query-builder/node_modules/bun-query-builder'),
        path.join(root, 'node_modules/@stacksjs/orm/node_modules/bun-query-builder'),
      ],
    },
    {
      name: 'ts-rate-limiter',
      candidates: [
        path.join(root, 'node_modules/ts-rate-limiter'),
        path.join(root, 'node_modules/@stacksjs/bun-router/node_modules/ts-rate-limiter'),
      ],
    },
  ].flatMap(({ name, candidates }) => {
    const dir = candidates.find(candidate => fs.existsSync(path.join(candidate, 'package.json')))
    return dir ? [{ name, dir }] : []
  })

  const built = await Bun.build({
    entrypoints: [entrypoint],
    target: 'browser',
    format: 'esm',
    minify: options.minify ?? true,
    define: {
      'import.meta.url': JSON.stringify(`file:///${virtualOutfile.replace(/\\/g, '/').replace(/^\/+/, '')}`),
      'import.meta.dir': JSON.stringify(path.dirname(virtualOutfile)),
      'import.meta.path': JSON.stringify(virtualOutfile),
      'import.meta.main': 'false',
    },
    plugins: [{
      name: 'home-app-runtime-builtins',
      setup(build) {
        build.onResolve({ filter: HOME_APP_BUILTIN_FILTER }, args => ({
          path: args.path,
          namespace: 'home-app-builtin',
        }))
        build.onLoad({ filter: /.*/, namespace: 'home-app-builtin' }, args => ({
          contents: shims[args.path] ?? `module.exports = globalThis.__zigjs_require(${JSON.stringify(args.path)});`,
          loader: 'js',
        }))
        build.onResolve({ filter: HOME_APP_PACKAGE_SHIM_FILTER }, args => ({
          path: args.path,
          namespace: 'home-app-pkg-shim',
        }))
        build.onLoad({ filter: /.*/, namespace: 'home-app-pkg-shim' }, args => ({
          contents: HOME_APP_PACKAGE_SHIMS[args.path] ?? PRUNED_MODULE_SHIM,
          loader: 'js',
        }))
        build.onResolve({ filter: HOME_APP_PRUNED_PACKAGE_FILTER }, args => ({
          path: args.path,
          namespace: 'home-app-pruned',
        }))
        build.onResolve({ filter: HOME_APP_PRUNED_STORAGE_ADAPTER_FILTER }, (args) => {
          if (args.importer.includes('@stacksjs/storage') || args.importer.includes('@stacksjs\\storage')) {
            return { path: args.path, namespace: 'home-app-pruned' }
          }
          return undefined
        })
        build.onLoad({ filter: /.*/, namespace: 'home-app-pruned' }, () => ({
          contents: PRUNED_MODULE_SHIM,
          loader: 'js',
        }))
        for (const pkg of canonicalPackages) {
          const escaped = pkg.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          build.onResolve({ filter: new RegExp(`^${escaped}(?:/(.*))?$`) }, (args) => {
            const subpath = args.path === pkg.name ? undefined : args.path.slice(pkg.name.length + 1)
            // Desktop only calls codec/metadata APIs (`decode`, `encode`, `getMetadata`)
            // on root `ts-images` imports (e.g. `@stacksjs/storage/dist/file-info.js`);
            // route bare `ts-images` to `ts-images/codecs` so OG/icon/splash generators
            // stay out of the desktop bundle.
            const resolved = pkg.name === 'ts-images' && !subpath
              ? (resolveCanonicalPackageFile(pkg.dir, 'codecs') ?? resolveCanonicalPackageFile(pkg.dir, undefined))
              : resolveCanonicalPackageFile(pkg.dir, subpath)
            return resolved ? { path: resolved } : undefined
          })
        }
      },
    }],
  })
  if (!built.success) {
    throw new Error(`Bundling ${entrypoint} for home-app failed: ${built.logs.map(l => l.message).join('; ')}`)
  }
  const output = built.outputs[0]
  if (!output)
    throw new Error(`Bundling ${entrypoint} for home-app produced no output.`)

  const rawCode = (await output.text())
    .replace(/^#![^\n]*\n/, '')
    .replace(/\bimport\s+([$\w]+)\s+from\s*["'](?:node:)?process["'];?/g, 'const $1=globalThis.process;')
    .replace(/\bimport\.meta\.require\b/g, 'globalThis.__zigjs_require')
    .replace(/\bimport\.meta\.resolve\b/g, '(s=>s)')
  return `(async () => {\n${RUNTIME_PRELUDE}\n${rawCode}\n})().catch(e => { console.error(e && e.stack ? e.stack : String(e)); process.exit(1); });\n`
}

/**
 * Copy prerendered desktop views and client scripts into `destWebDir` and
 * emit `web-manifest.json` mapping URL paths to staged relative file paths.
 * Preserves compiled script extensions (e.g. `/assets/scripts/foo.ts` ->
 * `assets/scripts/foo.ts.js`) so `staticContentType` serves the right MIME type.
 */
export function stageDesktopWebAssets(
  viewFiles: Record<string, string>,
  destWebDir: string,
): { count: number, totalBytes: number, manifestPath: string } {
  fs.rmSync(destWebDir, { recursive: true, force: true })
  fs.mkdirSync(destWebDir, { recursive: true })

  const manifest: Record<string, string> = {}
  let totalBytes = 0
  const entries = Object.entries(viewFiles).sort(([a], [b]) => a.localeCompare(b))

  for (const [urlPath, srcFile] of entries) {
    const cleanRel = urlPath.replace(/^\/+/, '')
    if (!cleanRel || cleanRel.includes('..') || cleanRel.includes('\0'))
      throw new Error(`Refusing unsafe desktop web asset path: ${urlPath}`)

    const srcExt = path.extname(srcFile)
    const urlExt = path.extname(cleanRel)
    const stagedRel = srcExt && urlExt && srcExt !== urlExt
      ? `${cleanRel}${srcExt}`
      : cleanRel

    const destPath = path.join(destWebDir, ...stagedRel.split('/'))
    fs.mkdirSync(path.dirname(destPath), { recursive: true })
    fs.copyFileSync(srcFile, destPath)
    totalBytes += fs.statSync(destPath).size
    manifest[urlPath] = stagedRel
  }

  const manifestPath = path.join(destWebDir, 'web-manifest.json')
  fs.writeFileSync(manifestPath, JSON.stringify(manifest))
  return { count: entries.length, totalBytes, manifestPath }
}

export type HomeAppWebviewEntryOptions = Omit<Parameters<typeof renderWebviewEntry>[0], 'viewFiles' | 'stxViews' | 'embeddedRuntime'>

/**
 * Render the desktop webview entrypoint for `home-app` by reusing Stacks'
 * `renderWebviewEntry` (config, routes, actions, middleware, migrations,
 * prepare hook) while resolving static view assets from the staged
 * `web/web-manifest.json` directory instead of `Bun.embeddedFiles`.
 */
export function renderHomeAppWebviewEntry(options: HomeAppWebviewEntryOptions): string {
  const base = renderWebviewEntry({
    ...options,
    viewFiles: undefined,
    stxViews: undefined,
    embeddedRuntime: undefined,
  })

  const webLoader = [
    'import { existsSync as __webExistsSync, readFileSync as __webReadFileSync } from "node:fs"',
    'import { dirname as __webDirname, join as __webJoin, resolve as __webResolve } from "node:path"',
    'function __loadStagedWebViews() {',
    '  const execDir = __webDirname(process.execPath)',
    '  const candidates = [',
    '    process.env.POSTLINE_WEB_ROOT,',
    '    __webResolve(execDir, "..", "Resources", "web"),',
    '    __webResolve(execDir, "resources", "web"),',
    '    __webResolve(process.cwd(), "resources", "web"),',
    '  ].filter(Boolean)',
    '  for (const dir of candidates) {',
    '    const manifestPath = __webJoin(dir, "web-manifest.json")',
    '    if (!__webExistsSync(manifestPath)) continue',
    '    process.env.POSTLINE_WEB_ROOT = dir',
    '    const raw = JSON.parse(__webReadFileSync(manifestPath, "utf8"))',
    '    const files = {}',
    '    for (const [urlPath, relPath] of Object.entries(raw))',
    '      files[urlPath] = __webJoin(dir, ...String(relPath).split("/"))',
    '    return { kind: "embedded", files }',
    '  }',
    '  return { kind: "none" }',
    '}',
  ].join('\n')

  if (!base.includes("views: { kind: 'none' },"))
    throw new Error('Unexpected renderWebviewEntry output: missing views placeholder.')

  return base
    .replace("import process from 'node:process'", `import process from 'node:process'\n${webLoader}`)
    .replace("views: { kind: 'none' },", 'views: __loadStagedWebViews(),')
}

/**
 * Patch a Windows PE32/PE32+ binary's Optional Header Subsystem field from
 * Console (3) to Windows GUI (2) so launching the executable does not flash a
 * console window. Mirrors `home-app patch-gui`.
 */
export function patchPeSubsystemGui(bytes: Buffer): boolean {
  if (bytes.length < 0x40 || bytes[0] !== 0x4D || bytes[1] !== 0x5A) // 'MZ'
    return false
  const peOff = bytes.readUInt32LE(0x3C)
  if (peOff + 24 + 70 > bytes.length)
    return false
  if (bytes[peOff] !== 0x50 || bytes[peOff + 1] !== 0x45 || bytes[peOff + 2] !== 0 || bytes[peOff + 3] !== 0)
    return false
  const optOff = peOff + 24
  const magic = bytes.readUInt16LE(optOff)
  if (magic !== 0x10B && magic !== 0x20B)
    return false
  bytes.writeUInt16LE(2, optOff + 68) // IMAGE_SUBSYSTEM_WINDOWS_GUI
  bytes.writeUInt32LE(0, optOff + 64) // Zero PE CheckSum
  return true
}

/** Standard IEEE 802.3 CRC-32 (matches `std.hash.Crc32.hash` in `home-app`). */
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++)
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(data: Uint8Array): number {
  let c = 0xFFFFFFFF
  for (let i = 0; i < data.length; i++)
    c = (CRC32_TABLE[(c ^ (data[i] ?? 0)) & 0xFF] ?? 0) ^ (c >>> 8)
  return (c ^ 0xFFFFFFFF) >>> 0
}

/**
 * Assemble a standalone `home-app` executable by appending the `HOMEAPP1`
 * trailer `[u64 payload_len][u32 crc32]["HOMEAPP1"]` to a base `home-app`
 * binary. Works identically on macOS, Linux, and Windows (including cross-host).
 */
export function writeStandaloneHomeApp(
  runtimeBinaryPath: string,
  bundleSource: string,
  outfile: string,
  options: { windowsGui?: boolean } = {},
): void {
  let base = Buffer.from(fs.readFileSync(runtimeBinaryPath))
  if (base.length >= TRAILER_SIZE) {
    const tailMagic = base.subarray(base.length - 8).toString('ascii')
    if (tailMagic === 'HOMEAPP1' || tailMagic === 'ZIGJSAPP') {
      const prevLen = Number(base.readBigUInt64LE(base.length - TRAILER_SIZE))
      if (prevLen > 0 && prevLen <= base.length - TRAILER_SIZE)
        base = base.subarray(0, base.length - TRAILER_SIZE - prevLen)
    }
  }

  if (options.windowsGui)
    patchPeSubsystemGui(base)

  const payload = Buffer.from(bundleSource, 'utf8')
  const trailer = Buffer.alloc(TRAILER_SIZE)
  trailer.writeBigUInt64LE(BigInt(payload.length), 0)
  trailer.writeUInt32LE(crc32(payload), 8)
  HOME_APP_TRAILER_MAGIC.copy(trailer, 12)

  fs.mkdirSync(path.dirname(outfile), { recursive: true })
  fs.writeFileSync(outfile, Buffer.concat([base, payload, trailer]))
  if (process.platform !== 'win32' && !outfile.endsWith('.exe'))
    fs.chmodSync(outfile, 0o755)
}
