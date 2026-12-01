import { cp, lstat, mkdir, mkdtemp, readlink, readdir, realpath, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import process from 'node:process'
import { codesignArgs } from '@stacksjs/desktop-build'
import { loadWebviewDesktop, resignWebviewMacosApp, WEBVIEW_DEFAULTS } from '@stacksjs/desktop-build/webview-app'
import { verifyDeploymentTarget } from './macos-deployment-target'

const sources = {
  clamav: {
    name: 'clamav-1.5.5',
    url: 'https://github.com/Cisco-Talos/clamav/releases/download/clamav-1.5.5/clamav-1.5.5.tar.gz',
    sha256: '90284644e5568732c15fc4f4312fd0f09ac14c14e5b29fba3909d4da4e281b1e',
    license: 'COPYING.txt',
  },
  openssl: {
    name: 'openssl-3.6.5',
    url: 'https://github.com/openssl/openssl/releases/download/openssl-3.6.5/openssl-3.6.5.tar.gz',
    sha256: 'a2157c2830efdec3788939b00c9b0638306d3f0bbb76dc4832ee503bb397df98',
    license: 'LICENSE.txt',
  },
  pcre2: {
    name: 'pcre2-10.49',
    url: 'https://github.com/PCRE2Project/pcre2/releases/download/pcre2-10.49/pcre2-10.49.tar.gz',
    sha256: '929f0b20e62879252a15886b06c89f1edef61a363cbd5826fb041080a5e557ae',
    license: 'LICENCE.md',
  },
  jsonc: {
    name: 'json-c-0.18',
    url: 'https://s3.amazonaws.com/json-c_releases/releases/json-c-0.18.tar.gz',
    sha256: '876ab046479166b869afc6896d288183bbc0e5843f141200c677b3e8dfb11724',
    license: 'COPYING',
  },
} as const

const libraryFamilies = ['libclamav', 'libclammspack', 'libclamunrar', 'libclamunrar_iface', 'libfreshclam']
const scannerCommands = ['clamd', 'freshclam']
const scannerCachePath = 'storage/framework/cache/mac-scanner'

async function macMinimum(root: string) {
  const config = await loadWebviewDesktop(root)
  if (!config) throw new Error('The desktop signing configuration is missing.')
  return { config, minimum: config.macos?.minimumSystemVersion ?? WEBVIEW_DEFAULTS.minimumSystemVersion }
}

async function scannerKey(minimum: string): Promise<string> {
  const tools = [
    ['/usr/bin/xcrun', '--sdk', 'macosx', '--show-sdk-build-version'],
    ['/usr/bin/clang', '--version'],
    ['/usr/bin/clang++', '--version'],
    ['/usr/bin/ar', '-V'],
    ['/usr/bin/make', '--version'],
    ['/usr/bin/perl', '-V:version'],
    ['cmake', '--version'],
    ['ninja', '--version'],
    ['cargo', '-Vv'],
    ['rustc', '-Vv'],
  ]
  const versions = tools.map((command) => {
    const result = Bun.spawnSync(command)
    // Apple's ar prints its version alongside usage and returns nonzero.
    if (result.exitCode !== 0 && command[0] !== '/usr/bin/ar')
      throw new Error(`Could not identify the scanner build tool ${command[0]}.`)
    return (result.stdout.toString() + result.stderr.toString()).trim()
  })
  const recipe = await Bun.file(import.meta.path).text()
  return new Bun.CryptoHasher('sha256').update(JSON.stringify({ minimum, versions, recipe })).digest('hex')
}

function buildEnvironment(minimum: string) {
  const { PATH, HOME, TMPDIR, DEVELOPER_DIR, RUSTUP_HOME, HTTP_PROXY, HTTPS_PROXY, ALL_PROXY, NO_PROXY } = process.env
  return {
    PATH, HOME, TMPDIR, DEVELOPER_DIR, RUSTUP_HOME, HTTP_PROXY, HTTPS_PROXY, ALL_PROXY, NO_PROXY,
    MACOSX_DEPLOYMENT_TARGET: minimum,
    OPENSSL_STATIC: '1',
    CARGO_BUILD_JOBS: '2',
    CC: '/usr/bin/clang',
    CXX: '/usr/bin/clang++',
    AR: '/usr/bin/ar',
    RANLIB: '/usr/bin/ranlib',
  }
}

/** Validate the copied files and aliases before a cache can supply binaries. */
async function describePayload(directory: string) {
  const directoryPath = await realpath(directory)
  const binaries: string[] = []
  const libraries = new Set<string>()
  const receipt: Record<string, string> = {}
  for (const folder of ['Helpers', 'Frameworks']) {
    const path = join(directoryPath, folder)
    if (!(await lstat(path)).isDirectory()) throw new Error(`Invalid scanner cache directory ${folder}.`)
    const names = (await readdir(path)).sort()
    if (folder === 'Helpers' && names.join(',') !== scannerCommands.join(','))
      throw new Error('Invalid scanner helper list.')
    for (const name of names) {
      const file = join(path, name)
      const entry = await lstat(file)
      if (folder === 'Frameworks') {
        if (!libraryFamilies.some(family => name === `${family}.dylib` || name.startsWith(`${family}.`) && /^\d+(\.\d+)*\.dylib$/.test(name.slice(family.length + 1))))
          throw new Error(`Unexpected scanner library ${name}.`)
        libraries.add(name)
      }
      if (entry.isSymbolicLink() && folder === 'Frameworks') {
        const alias = await readlink(file)
        if (!names.includes(alias) || dirname(await realpath(file)) !== path)
          throw new Error(`Invalid scanner library alias ${name}.`)
        receipt[`${folder}/${name}`] = `link:${alias}`
      }
      else {
        if (!entry.isFile()) throw new Error(`Invalid scanner file ${name}.`)
        const hash = new Bun.CryptoHasher('sha256')
        for await (const chunk of Bun.file(file).stream()) hash.update(chunk)
        receipt[`${folder}/${name}`] = hash.digest('hex')
        binaries.push(`${folder}/${name}`)
      }
    }
  }
  if (!libraryFamilies.every(family => binaries.some(path => path.startsWith(`Frameworks/${family}.`))))
    throw new Error('The Mac scanner payload is missing a dynamic library.')
  return { binaries, libraries, receipt: JSON.stringify(receipt) }
}

async function readCache(directory: string) {
  try {
    if (!(await lstat(directory)).isDirectory()) return null
    const payload = await describePayload(directory)
    if (await Bun.file(join(directory, 'receipt.json')).text() === payload.receipt) return payload
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Ignoring an invalid Mac scanner cache:', error)
  }
  return null
}

function run(command: string[], cwd: string, env = process.env): void {
  const result = Bun.spawnSync(command, { cwd, env, stdout: 'inherit', stderr: 'inherit' })
  if (result.exitCode !== 0) throw new Error(`${command[0]} failed while preparing the Mac scanner.`)
}

async function prepareSource(spec: typeof sources[keyof typeof sources], stage: string, resources: string): Promise<string> {
  const archive = join(resources, `${spec.name}.tar.gz`)
  const response = await fetch(spec.url, { signal: AbortSignal.timeout(300_000) })
  if (!response.ok) throw new Error(`Could not download ${spec.name} (HTTP ${response.status}).`)
  await Bun.write(archive, response)
  const hash = new Bun.CryptoHasher('sha256')
  for await (const chunk of Bun.file(archive).stream()) hash.update(chunk)
  if (hash.digest('hex') !== spec.sha256) throw new Error(`The release digest did not match for ${spec.name}.`)
  run(['/usr/bin/tar', '-xf', archive, '-C', stage], stage)
  const directory = join(stage, spec.name)
  await cp(join(directory, spec.license), join(resources, `${spec.name}-license.txt`))
  return directory
}

function verifyMacBinary(binary: string, supported: string, libraries: ReadonlySet<string>): void {
  run(['/usr/bin/lipo', binary, '-verify_arch', 'arm64'], dirname(binary))
  verifyDeploymentTarget(binary, supported, ['/usr/bin/vtool', '-show-build', binary])

  const links = Bun.spawnSync(['/usr/bin/otool', '-L', binary])
  if (links.exitCode !== 0) throw new Error(`Could not verify the libraries for ${binary}.`)
  for (const dependency of links.stdout.toString().matchAll(/^\s+(.+?) \(compatibility version /gm)) {
    const path = dependency[1]!
    if (path.startsWith('/usr/lib/') || path.startsWith('/System/Library/')) continue
    if (path === `@rpath/${basename(path)}` && libraries.has(basename(path))) continue
    throw new Error(`${binary} depends on an unbundled library ${path}.`)
  }
}

async function compileScanner(clamav: string, openssl: string, pcre2: string, jsonc: string, minimum: string, stage: string, payload: string) {
  const prefix = join(stage, 'scanner-dependencies')
  const build = join(stage, 'clamav-build')
  const env = buildEnvironment(minimum)
  const cmakeOptions = [
    '-G', 'Ninja', '-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_OSX_ARCHITECTURES=arm64',
    '-DCMAKE_POSITION_INDEPENDENT_CODE=ON', '-DCMAKE_AR=/usr/bin/ar', '-DCMAKE_RANLIB=/usr/bin/ranlib',
    `-DCMAKE_OSX_DEPLOYMENT_TARGET=${minimum}`, `-DCMAKE_INSTALL_PREFIX=${prefix}`,
    '-DCMAKE_C_FLAGS=-Werror=unguarded-availability-new', '-DCMAKE_CXX_FLAGS=-Werror=unguarded-availability-new',
  ]
  const nativeLibraries = join(prefix, 'lib')

  // Use the SDK's platform libraries and statically link the three external
  // dependencies so the bundle can run on a machine with an empty package store.
  run([
    '/usr/bin/perl', 'Configure', 'darwin64-arm64-cc', 'no-shared', 'no-apps', 'no-docs', 'no-tests',
    `--prefix=${prefix}`, '--openssldir=/etc/ssl', '--libdir=lib',
  ], openssl, env)
  run(['/usr/bin/make', '-j4', 'build_libs'], openssl, env)
  run(['/usr/bin/make', 'install_dev'], openssl, env)
  for (const [directory, options] of [
    [pcre2, ['-DPCRE2_BUILD_TESTS=OFF', '-DPCRE2_BUILD_PCRE2GREP=OFF']],
    [jsonc, ['-DBUILD_TESTING=OFF', '-DBUILD_APPS=OFF']],
  ] as const) {
    const output = join(stage, `${basename(directory)}-build`)
    run(['cmake', '-S', directory, '-B', output, ...cmakeOptions, '-DBUILD_SHARED_LIBS=OFF', ...options], stage, env)
    run(['cmake', '--build', output, '--target', 'install', '--parallel', '4'], stage, env)
  }
  // The linker can accept archive members targeting a newer OS and still
  // write the requested deployment target into the resulting library.
  for (const name of ['libssl.a', 'libcrypto.a', 'libpcre2-8.a', 'libjson-c.a']) {
    const archive = join(nativeLibraries, name)
    verifyDeploymentTarget(archive, minimum, ['/usr/bin/otool', '-arch', 'arm64', '-l', archive])
  }
  run([
    'cmake', '-S', clamav, '-B', build, ...cmakeOptions,
    '-DCMAKE_BUILD_WITH_INSTALL_RPATH=ON', '-DCMAKE_INSTALL_NAME_DIR=@rpath',
    '-DCMAKE_INSTALL_RPATH=@loader_path/../Frameworks',
    '-DENABLE_TESTS=OFF', '-DENABLE_MILTER=OFF', '-DENABLE_CLAMONACC=OFF',
    '-DENABLE_EXAMPLES=OFF', '-DENABLE_MAN_PAGES=OFF', '-DENABLE_JSON_SHARED=OFF',
    `-DOPENSSL_ROOT_DIR=${prefix}`, '-DOPENSSL_USE_STATIC_LIBS=ON',
    `-DCMAKE_PREFIX_PATH=${prefix}`, `-DJSONC_LIBRARY=${join(nativeLibraries, 'libjson-c.a')}`,
    `-DPCRE2_LIBRARY=${join(nativeLibraries, 'libpcre2-8.a')}`,
    `-DPCRE2_LIBRARY_RELEASE=${join(nativeLibraries, 'libpcre2-8.a')}`,
  ], stage, env)
  // ClamAV loads archive support at runtime, so the helper targets do not build it.
  run(['cmake', '--build', build, '--target', 'clamd', 'freshclam-bin', 'clamunrar_iface', '--parallel', '4'], stage, env)

  const helpers = join(payload, 'Helpers')
  const frameworks = join(payload, 'Frameworks')
  await Promise.all([helpers, frameworks].map(path => mkdir(path, { recursive: true })))
  for (const directory of libraryFamilies) {
    const source = join(build, directory)
    const files = (await readdir(source)).filter(name => name.endsWith('.dylib'))
    for (const name of files) await cp(join(source, name), join(frameworks, name), { verbatimSymlinks: true })
  }
  for (const name of scannerCommands) await cp(join(build, name, name), join(helpers, name))
}

export async function bundleMacScanner(root: string, app: string, stage: string, signingIdentity: string): Promise<void> {
  const { config, minimum } = await macMinimum(root)
  const contents = join(app, 'Contents')
  const resources = join(contents, 'Resources', 'ClamAV')
  const helpers = join(contents, 'Helpers')
  await mkdir(join(resources, 'certs'), { recursive: true })

  // Release signing starts from the pinned sources. Pull request and CI builds
  // can share an unsigned payload without giving their cache signing authority.
  const cache = signingIdentity === '-' && process.env.POSTLINE_CACHE_MAC_SCANNER === '1'
    ? join(root, scannerCachePath, await scannerKey(minimum))
    : undefined
  const cached = cache ? await readCache(cache) : null
  const payload = cached && cache ? cache : join(stage, 'scanner-payload')
  const [clamav, openssl, pcre2, jsonc] = await Promise.all([
    prepareSource(sources.clamav, stage, resources),
    prepareSource(sources.openssl, stage, resources),
    prepareSource(sources.pcre2, stage, resources),
    prepareSource(sources.jsonc, stage, resources),
  ])
  await cp(join(clamav, 'certs', 'clamav.crt'), join(resources, 'certs', 'clamav.crt'))
  await cp(join(clamav, 'libclamunrar', 'license.txt'), join(resources, 'unrar-license.txt'))
  if (cached) console.log('Using cached Mac scanner binaries.')
  else await compileScanner(clamav, openssl, pcre2, jsonc, minimum, stage, payload)

  const { binaries, libraries, receipt } = cached ?? await describePayload(payload)
  for (const folder of ['Helpers', 'Frameworks'])
    await cp(join(payload, folder), join(contents, folder), { recursive: true, verbatimSymlinks: true })
  for (const relative of binaries) {
    const binary = join(contents, relative)
    verifyMacBinary(binary, minimum, libraries)
    // Ad-hoc builds have no team identifier. Distributable helpers and their
    // libraries are signed with hardened runtime and share the app's team.
    const sign = signingIdentity === '-'
      ? ['/usr/bin/codesign', '--force', '--sign', '-', binary]
      : codesignArgs({ identity: signingIdentity, target: binary })
    run(sign, stage)
  }
  resignWebviewMacosApp({
    appPath: app,
    config,
    signingIdentity,
    entitlementsPath: join(dirname(app), 'Postline.entitlements'),
  })
  run(['/usr/bin/codesign', '--verify', '--deep', '--strict', app], stage)
  for (const name of scannerCommands)
    run([join(helpers, name), '--config-file=/dev/null', '--version'], stage)
  if (cache && !cached) {
    await mkdir(dirname(cache), { recursive: true })
    const temporary = await mkdtemp(join(dirname(cache), '.scanner-'))
    try {
      for (const folder of ['Helpers', 'Frameworks'])
        await cp(join(payload, folder), join(temporary, folder), { recursive: true, verbatimSymlinks: true })
      await Bun.write(join(temporary, 'receipt.json'), receipt)
      try { await rename(temporary, cache) }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'EEXIST' && code !== 'ENOTEMPTY') throw error
        if (!await readCache(cache)) console.warn('The existing Mac scanner cache is invalid. The app uses the verified cold build.')
      }
    }
    finally {
      await rm(temporary, { recursive: true, force: true })
    }
  }
}

if (import.meta.main) {
  const { minimum } = await macMinimum(join(import.meta.dir, '..'))
  const key = await scannerKey(minimum)
  console.log(`key=postline-mac-scanner-${key}`)
  console.log(`path=${scannerCachePath}/${key}`)
}
