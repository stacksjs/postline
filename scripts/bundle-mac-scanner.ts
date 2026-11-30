import { cp, mkdir, readdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import process from 'node:process'
import { codesignArgs } from '@stacksjs/desktop-build'
import { loadWebviewDesktop, resignWebviewMacosApp, WEBVIEW_DEFAULTS } from '@stacksjs/desktop-build/webview-app'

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

export function verifyDeploymentTarget(file: string, supported: string, command: string[]): void {
  const result = Bun.spawnSync(command)
  const versions = Array.from(result.stdout.toString().matchAll(/^\s+minos ([0-9.]+)$/gm), match => match[1]!)
  if (result.exitCode !== 0 || !versions.length) throw new Error(`Could not verify the macOS deployment target for ${file}.`)
  const normalize = (version: string) => `${version}.0.0`.split('.').slice(0, 3).join('.')
  const tooNew = versions.find(version => Bun.semver.order(normalize(version), normalize(supported)) > 0)
  if (tooNew) throw new Error(`${file} requires macOS ${tooNew}, and this Postline app supports macOS ${supported}.`)
}

function verifyMacBinary(binary: string, supported: string, libraries: ReadonlySet<string>): void {
  run(['/usr/bin/lipo', '-verify_arch', 'arm64', binary], dirname(binary))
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

export async function bundleMacScanner(root: string, app: string, stage: string, signingIdentity: string): Promise<void> {
  const config = await loadWebviewDesktop(root)
  if (!config) throw new Error('The desktop signing configuration is missing.')
  const minimum = config.macos?.minimumSystemVersion ?? WEBVIEW_DEFAULTS.minimumSystemVersion
  const contents = join(app, 'Contents')
  const helpers = join(contents, 'Helpers')
  const frameworks = join(contents, 'Frameworks')
  const resources = join(contents, 'Resources', 'ClamAV')
  await Promise.all([helpers, frameworks, resources].map(path => mkdir(path, { recursive: true })))

  const [clamav, openssl, pcre2, jsonc] = await Promise.all([
    prepareSource(sources.clamav, stage, resources),
    prepareSource(sources.openssl, stage, resources),
    prepareSource(sources.pcre2, stage, resources),
    prepareSource(sources.jsonc, stage, resources),
  ])

  const prefix = join(stage, 'scanner-dependencies')
  const build = join(stage, 'clamav-build')
  const env = {
    ...process.env,
    MACOSX_DEPLOYMENT_TARGET: minimum,
    OPENSSL_STATIC: '1',
    CARGO_BUILD_JOBS: '2',
    CC: '/usr/bin/clang',
    CXX: '/usr/bin/clang++',
    AR: '/usr/bin/ar',
    RANLIB: '/usr/bin/ranlib',
  }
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

  await mkdir(join(resources, 'certs'), { recursive: true })
  await cp(join(clamav, 'certs', 'clamav.crt'), join(resources, 'certs', 'clamav.crt'))
  await cp(join(clamav, 'libclamunrar', 'license.txt'), join(resources, 'unrar-license.txt'))
  const libraries = new Set<string>()
  const binaries: string[] = []
  for (const directory of ['libclamav', 'libclammspack', 'libclamunrar', 'libclamunrar_iface', 'libfreshclam']) {
    const files = (await readdir(join(build, directory), { withFileTypes: true })).filter(file => file.name.endsWith('.dylib'))
    if (!files.some(file => file.isFile())) throw new Error(`The Mac scanner build is missing the ${directory} dynamic library.`)
    for (const file of files) {
      const target = join(frameworks, file.name)
      await cp(join(build, directory, file.name), target, { verbatimSymlinks: true })
      libraries.add(file.name)
      if (file.isFile()) binaries.push(target)
    }
  }
  for (const name of ['clamd', 'freshclam']) {
    const target = join(helpers, name)
    await cp(join(build, name, name), target)
    binaries.push(target)
  }
  for (const binary of binaries) {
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
  for (const name of ['clamd', 'freshclam'])
    run([join(helpers, name), '--config-file=/dev/null', '--version'], stage)
}
