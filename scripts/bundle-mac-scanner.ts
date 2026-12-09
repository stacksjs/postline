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

const clamavLibraryFamilies = ['libclamav', 'libclammspack', 'libclamunrar', 'libclamunrar_iface', 'libfreshclam']
const opensslLibraryFamilies = ['libcrypto', 'libssl']
const libraryFamilies = [...clamavLibraryFamilies, ...opensslLibraryFamilies]
const scannerCommands = ['clamd', 'freshclam']
const scannerCachePath = 'storage/framework/cache/mac-scanner'

function renderSourceOffer(): string {
  const entries = Object.values(sources)
    .map(spec => `- ${spec.name}\n  URL: ${spec.url}\n  SHA-256: ${spec.sha256}`)
    .join('\n')
  return [
    'Postline — Corresponding Source Offer for Bundled Upload Scanner',
    '=================================================================',
    '',
    'Postline bundles ClamAV (licensed under the GNU General Public License,',
    'version 2, with the OpenSSL linking exception) along with bundled',
    'dependencies (OpenSSL, PCRE2, json-c) built from pinned upstream',
    'source releases by scripts/bundle-mac-scanner.ts in:',
    '  https://github.com/stacksjs/postline',
    '',
    'In accordance with Section 3(b) of the GNU General Public License v2,',
    'Open Web Foundation offers to provide any third party, for a period of',
    'at least three (3) years from the date of this distribution, a complete',
    'machine-readable copy of the corresponding source code for a charge no',
    'more than the cost of physically performing source distribution, or free',
    'of charge by network download from the pinned upstream archives below:',
    '',
    entries,
    '',
    'Build recipe and exact compiler/linker flags:',
    '  https://github.com/stacksjs/postline/blob/main/scripts/bundle-mac-scanner.ts',
    '',
    'To request a copy of the corresponding source code, open an issue or',
    'contact the maintainers at https://github.com/stacksjs/postline.',
    '',
  ].join('\n')
}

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

function buildEnvironment(minimum: string, opensslPrefix: string) {
  const { PATH, HOME, TMPDIR, DEVELOPER_DIR, RUSTUP_HOME, HTTP_PROXY, HTTPS_PROXY, ALL_PROXY, NO_PROXY } = process.env
  const cargoJobs = String(Math.max(1, Math.min(4, Number.parseInt(process.env.POSTLINE_CARGO_JOBS || (process.env.CI ? '4' : '2'), 10) || 2)))
  return {
    PATH, HOME, TMPDIR, DEVELOPER_DIR, RUSTUP_HOME, HTTP_PROXY, HTTPS_PROXY, ALL_PROXY, NO_PROXY,
    MACOSX_DEPLOYMENT_TARGET: minimum,
    OPENSSL_DIR: opensslPrefix,
    OPENSSL_STATIC: '0',
    CARGO_BUILD_JOBS: cargoJobs,
    // Optimize ClamAV's Rust staticlib (libclamav_rust) for compact release size.
    CARGO_PROFILE_RELEASE_OPT_LEVEL: 'z',
    CARGO_PROFILE_RELEASE_LTO: 'thin',
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '1',
    CARGO_PROFILE_RELEASE_STRIP: 'symbols',
    CARGO_PROFILE_RELEASE_PANIC: 'abort',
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
  const resourcesDir = join(directoryPath, 'Resources')
  if (!(await lstat(resourcesDir)).isDirectory()) throw new Error('Invalid scanner cache directory Resources.')
  const requiredResources = [
    'certs/clamav.crt',
    'unrar-license.txt',
    'SOURCE_OFFER.txt',
    ...Object.values(sources).map(spec => `${spec.name}-license.txt`),
  ]
  for (const rel of requiredResources) {
    const file = join(resourcesDir, rel)
    if (!(await lstat(file)).isFile()) throw new Error(`Missing cached scanner resource ${rel}.`)
    const hash = new Bun.CryptoHasher('sha256')
    for await (const chunk of Bun.file(file).stream()) hash.update(chunk)
    receipt[`Resources/${rel}`] = hash.digest('hex')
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
  // Keep the source tarballs in the temporary build stage — never inside the
  // shipped .app bundle (they add 117 MB of incompressible bytes). Licenses and
  // the GPLv2 §3(b) written source offer with pinned URLs/digests ship instead.
  const archive = join(stage, `${spec.name}.tar.gz`)
  let verified = false
  let lastError: Error | undefined
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(spec.url, { signal: AbortSignal.timeout(300_000) })
      if (!response.ok) throw new Error(`Could not download ${spec.name} (HTTP ${response.status}).`)
      await Bun.write(archive, response)
      const hash = new Bun.CryptoHasher('sha256')
      for await (const chunk of Bun.file(archive).stream()) hash.update(chunk)
      if (hash.digest('hex') !== spec.sha256) throw new Error(`The release digest did not match for ${spec.name}.`)
      verified = true
      break
    }
    catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      await rm(archive, { force: true })
    }
  }
  if (!verified) throw lastError ?? new Error(`Could not download ${spec.name}.`)
  run(['/usr/bin/tar', '-xf', archive, '-C', stage], stage)
  await rm(archive, { force: true })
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

async function compileScanner(minimum: string, stage: string, payload: string, payloadResources: string) {
  const prefix = join(stage, 'scanner-dependencies')
  const build = join(stage, 'clamav-build')
  const env = buildEnvironment(minimum, prefix)
  const jobs = String(Math.max(1, Math.min(4, Number.parseInt(process.env.POSTLINE_SCANNER_JOBS || '4', 10) || 4)))
  const sizeFlags = '-Os -ffunction-sections -fdata-sections -Werror=unguarded-availability-new'
  const staticDepFlags = `${sizeFlags} -fvisibility=hidden`
  const cmakeOptions = [
    '-G', 'Ninja', '-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_OSX_ARCHITECTURES=arm64',
    '-DCMAKE_POSITION_INDEPENDENT_CODE=ON', '-DCMAKE_AR=/usr/bin/ar', '-DCMAKE_RANLIB=/usr/bin/ranlib',
    `-DCMAKE_OSX_DEPLOYMENT_TARGET=${minimum}`, `-DCMAKE_INSTALL_PREFIX=${prefix}`,
    `-DCMAKE_C_FLAGS=${sizeFlags}`, `-DCMAKE_CXX_FLAGS=${sizeFlags}`,
    '-DCMAKE_SHARED_LINKER_FLAGS=-Wl,-dead_strip -Wl,-dead_strip_dylibs -Wl,-unexported_symbol,__R*',
    '-DCMAKE_EXE_LINKER_FLAGS=-Wl,-dead_strip -Wl,-dead_strip_dylibs',
  ]
  const nativeLibraries = join(prefix, 'lib')

  // Build and remove each dependency source tree in turn to keep peak disk usage low.
  // Build OpenSSL as shared libraries once so libclamav and libfreshclam share
  // libcrypto/libssl instead of statically duplicating ~3.8 MB of OpenSSL twice.
  // Omit legacy/unused algorithms, post-quantum suites, and unused protocols
  // while keeping hashes, TLS 1.2/1.3, X509, RSA, EC, AES, and PKCS7 for ClamAV.
  const openssl = await prepareSource(sources.openssl, stage, payloadResources)
  run([
    '/usr/bin/perl', 'Configure', 'darwin64-arm64-cc',
    'shared', 'no-apps', 'no-docs', 'no-tests',
    'no-legacy', 'no-engine', 'no-dso', 'no-comp', 'no-srp', 'no-psk',
    'no-dtls', 'no-dtls1', 'no-dtls1_2', 'no-quic', 'no-ssl3', 'no-tls1', 'no-tls1_1',
    'no-srtp', 'no-nextprotoneg', 'no-ct', 'no-ocsp', 'no-cmp', 'no-cms', 'no-ts',
    'no-http', 'no-ui-console', 'no-async', 'no-ec2m', 'no-dsa', 'no-dh',
    'no-ml-dsa', 'no-ml-kem', 'no-slh-dsa', 'no-argon2', 'no-lms',
    'no-chacha', 'no-poly1305', 'no-siphash', 'no-scrypt', 'no-blake2', 'no-rmd160',
    'no-bf', 'no-rc2', 'no-ocb', 'no-siv',
    'no-gost', 'no-aria', 'no-camellia', 'no-cast', 'no-idea', 'no-mdc2',
    'no-rc5', 'no-seed', 'no-sm2', 'no-sm3', 'no-sm4', 'no-whirlpool',
    '-Os', '-ffunction-sections', '-fdata-sections',
    `--prefix=${prefix}`, '--openssldir=/etc/ssl', '--libdir=lib',
  ], openssl, env)
  run(['/usr/bin/make', `-j${jobs}`, 'build_libs'], openssl, env)
  run(['/usr/bin/make', 'install_dev'], openssl, env)
  await rm(openssl, { recursive: true, force: true })

  // Remove static OpenSSL archives so CMake and Rust openssl-sys link the
  // shared @rpath dylibs instead of statically embedding duplicates.
  await Promise.all([
    rm(join(nativeLibraries, 'libcrypto.a'), { force: true }),
    rm(join(nativeLibraries, 'libssl.a'), { force: true }),
  ])
  const libcryptoDylib = join(nativeLibraries, 'libcrypto.3.dylib')
  const libsslDylib = join(nativeLibraries, 'libssl.3.dylib')
  run(['/bin/chmod', '0755', libcryptoDylib, libsslDylib], stage)
  run(['/usr/bin/install_name_tool', '-id', '@rpath/libcrypto.3.dylib', libcryptoDylib], stage)
  run(['/usr/bin/install_name_tool', '-id', '@rpath/libssl.3.dylib', libsslDylib], stage)
  const sslLinks = Bun.spawnSync(['/usr/bin/otool', '-L', libsslDylib]).stdout.toString()
  for (const match of sslLinks.matchAll(/^\s+(.+?\/libcrypto\.3\.dylib) \(compatibility version /gm))
    run(['/usr/bin/install_name_tool', '-change', match[1]!, '@rpath/libcrypto.3.dylib', libsslDylib], stage)
  for (const dylib of [libcryptoDylib, libsslDylib])
    verifyDeploymentTarget(dylib, minimum, ['/usr/bin/vtool', '-show-build', dylib])

  for (const [spec, options] of [
    [sources.pcre2, ['-DPCRE2_BUILD_TESTS=OFF', '-DPCRE2_BUILD_PCRE2GREP=OFF']],
    [sources.jsonc, ['-DBUILD_TESTING=OFF', '-DBUILD_APPS=OFF']],
  ] as const) {
    const directory = await prepareSource(spec, stage, payloadResources)
    const output = join(stage, `${basename(directory)}-build`)
    run([
      'cmake', '-S', directory, '-B', output, ...cmakeOptions,
      `-DCMAKE_C_FLAGS=${staticDepFlags}`, `-DCMAKE_CXX_FLAGS=${staticDepFlags}`,
      '-DBUILD_SHARED_LIBS=OFF', ...options,
    ], stage, env)
    run(['cmake', '--build', output, '--target', 'install', '--parallel', jobs], stage, env)
    await rm(directory, { recursive: true, force: true })
    await rm(output, { recursive: true, force: true })
  }

  // The linker can accept archive members targeting a newer OS and still
  // write the requested deployment target into the resulting library.
  for (const name of ['libpcre2-8.a', 'libjson-c.a']) {
    const archive = join(nativeLibraries, name)
    verifyDeploymentTarget(archive, minimum, ['/usr/bin/otool', '-arch', 'arm64', '-l', archive])
  }

  const clamav = await prepareSource(sources.clamav, stage, payloadResources)
  await cp(join(clamav, 'certs', 'clamav.crt'), join(payloadResources, 'certs', 'clamav.crt'))
  await cp(join(clamav, 'libclamunrar', 'license.txt'), join(payloadResources, 'unrar-license.txt'))
  await Bun.write(join(payloadResources, 'SOURCE_OFFER.txt'), renderSourceOffer())

  run([
    'cmake', '-S', clamav, '-B', build, ...cmakeOptions,
    '-DCMAKE_BUILD_WITH_INSTALL_RPATH=ON', '-DCMAKE_INSTALL_NAME_DIR=@rpath',
    '-DCMAKE_INSTALL_RPATH=@loader_path/../Frameworks',
    '-DENABLE_TESTS=OFF', '-DENABLE_MILTER=OFF', '-DENABLE_CLAMONACC=OFF',
    '-DENABLE_EXAMPLES=OFF', '-DENABLE_MAN_PAGES=OFF', '-DENABLE_JSON_SHARED=OFF',
    `-DOPENSSL_ROOT_DIR=${prefix}`, '-DOPENSSL_USE_STATIC_LIBS=OFF',
    `-DCMAKE_PREFIX_PATH=${prefix}`, `-DJSONC_LIBRARY=${join(nativeLibraries, 'libjson-c.a')}`,
    `-DPCRE2_LIBRARY=${join(nativeLibraries, 'libpcre2-8.a')}`,
    `-DPCRE2_LIBRARY_RELEASE=${join(nativeLibraries, 'libpcre2-8.a')}`,
  ], stage, env)
  // ClamAV loads archive support at runtime, so the helper targets do not build it.
  run(['cmake', '--build', build, '--target', 'clamd', 'freshclam-bin', 'clamunrar_iface', '--parallel', jobs], stage, env)

  const helpers = join(payload, 'Helpers')
  const frameworks = join(payload, 'Frameworks')
  await Promise.all([helpers, frameworks].map(path => mkdir(path, { recursive: true })))
  for (const directory of clamavLibraryFamilies) {
    const source = join(build, directory)
    const files = (await readdir(source)).filter(name => name.endsWith('.dylib'))
    for (const name of files) {
      const target = join(frameworks, name)
      await cp(join(source, name), target, { verbatimSymlinks: true })
      if (!(await lstat(target)).isSymbolicLink())
        run(['/usr/bin/strip', '-x', target], stage)
    }
  }
  for (const name of (await readdir(nativeLibraries)).filter(file =>
    opensslLibraryFamilies.some(family => file === `${family}.dylib` || (file.startsWith(`${family}.`) && /^\d+(\.\d+)*\.dylib$/.test(file.slice(family.length + 1)))))) {
    const target = join(frameworks, name)
    await cp(join(nativeLibraries, name), target, { verbatimSymlinks: true })
    if (!(await lstat(target)).isSymbolicLink())
      run(['/usr/bin/strip', '-x', target], stage)
  }
  for (const name of scannerCommands) {
    const target = join(helpers, name)
    await cp(join(build, name, name), target)
    run(['/usr/bin/strip', target], stage)
  }
  await rm(clamav, { recursive: true, force: true })
  await rm(build, { recursive: true, force: true })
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
  if (cached) {
    console.log('Using cached Mac scanner binaries.')
  }
  else {
    const payloadResources = join(payload, 'Resources')
    await mkdir(join(payloadResources, 'certs'), { recursive: true })
    await compileScanner(minimum, stage, payload, payloadResources)
  }

  const { binaries, libraries, receipt } = cached ?? await describePayload(payload)
  await cp(join(payload, 'Resources'), resources, { recursive: true })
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
      for (const folder of ['Helpers', 'Frameworks', 'Resources'])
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
