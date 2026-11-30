import { cp, mkdir, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { codesignArgs } from '@stacksjs/desktop-build'
import { loadWebviewDesktop, resignWebviewMacosApp, WEBVIEW_DEFAULTS } from '@stacksjs/desktop-build/webview-app'

const version = '1.5.5'
const release = `https://github.com/Cisco-Talos/clamav/releases/download/clamav-${version}/`
const installer = `clamav-${version}.macos.universal.pkg`
const source = `clamav-${version}.tar.gz`

function run(command: string[], cwd: string): void {
  const result = Bun.spawnSync(command, { cwd, stdout: 'inherit', stderr: 'inherit' })
  if (result.exitCode !== 0) throw new Error(`${command[0]} failed while preparing the Mac scanner.`)
}

async function download(name: string, path: string, sha256: string): Promise<void> {
  const response = await fetch(release + name)
  if (!response.ok) throw new Error(`Could not download ${name} (HTTP ${response.status}).`)
  await Bun.write(path, response)
  const hash = new Bun.CryptoHasher('sha256')
  for await (const chunk of Bun.file(path).stream()) hash.update(chunk)
  if (hash.digest('hex') !== sha256) throw new Error(`The ClamAV release digest did not match for ${name}.`)
}

function verifyMacMinimum(binary: string, supported: string): void {
  const result = Bun.spawnSync(['/usr/bin/vtool', '-show-build', binary])
  const minimum = result.stdout.toString().match(/^\s+minos ([0-9.]+)$/m)?.[1]
  if (result.exitCode !== 0 || !minimum) throw new Error(`Could not verify the macOS deployment target for ${binary}.`)
  const normalize = (version: string) => `${version}.0.0`.split('.').slice(0, 3).join('.')
  if (Bun.semver.order(normalize(minimum), normalize(supported)) > 0)
    throw new Error(`${binary} requires macOS ${minimum}, and this Postline app supports macOS ${supported}.`)
}

export async function bundleMacScanner(root: string, app: string, stage: string, signingIdentity: string): Promise<void> {
  const config = await loadWebviewDesktop(root)
  if (!config) throw new Error('The desktop signing configuration is missing.')
  const minimum = config.macos?.minimumSystemVersion ?? WEBVIEW_DEFAULTS.minimumSystemVersion
  const contents = join(app, 'Contents')
  const helpers = join(contents, 'Helpers')
  const frameworks = join(contents, 'Frameworks')
  const resources = join(contents, 'Resources', 'ClamAV')
  const packagePath = join(stage, installer)
  const expanded = join(stage, 'clamav-package')
  const payload = (part: 'programs' | 'libraries') => join(expanded, `clamav-${version}.macos.universal-${part}.pkg`, 'Payload', 'usr', 'local', 'clamav')

  await Promise.all([helpers, frameworks, resources].map(path => mkdir(path, { recursive: true })))
  await Promise.all([
    download(installer, packagePath, 'b69eecbfc4eba394d7ee44b07abe9d0215801c14819465876b6e5c739205fb51'),
    download(source, join(resources, source), '90284644e5568732c15fc4f4312fd0f09ac14c14e5b29fba3909d4da4e281b1e'),
  ])
  // These are release artifacts pinned by digest. Expand the installer without
  // executing any installation scripts or writing outside the staged bundle.
  run(['/usr/sbin/pkgutil', '--expand-full', packagePath, expanded], stage)
  await cp(join(expanded, 'Resources', 'License.txt'), join(resources, 'License.txt'))
  await cp(join(payload('programs'), 'etc', 'certs'), join(resources, 'certs'), { recursive: true })

  function stageBinary(from: string, to: string, rpath: string): void {
    run(['/usr/bin/lipo', from, '-thin', 'arm64', '-output', to], stage)
    verifyMacMinimum(to, minimum)
    run(['/usr/bin/install_name_tool', '-rpath', '/usr/local/clamav/lib', rpath, to], stage)
    // Ad-hoc builds have no team identifier. Harden the distributable build,
    // whose executables and libraries all share the app's signing team.
    const sign = signingIdentity === '-'
      ? ['/usr/bin/codesign', '--force', '--sign', '-', to]
      : codesignArgs({ identity: signingIdentity, target: to })
    run(sign, stage)
  }

  const libDir = join(payload('libraries'), 'lib')
  for (const file of await readdir(libDir, { withFileTypes: true })) {
    if (!file.name.endsWith('.dylib')) continue
    const from = join(libDir, file.name)
    const to = join(frameworks, file.name)
    if (file.isSymbolicLink()) await cp(from, to, { verbatimSymlinks: true })
    else stageBinary(from, to, '@loader_path')
  }
  const programs = payload('programs')
  stageBinary(join(programs, 'sbin', 'clamd'), join(helpers, 'clamd'), '@loader_path/../Frameworks')
  stageBinary(join(programs, 'bin', 'freshclam'), join(helpers, 'freshclam'), '@loader_path/../Frameworks')

  resignWebviewMacosApp({
    appPath: app,
    config,
    signingIdentity,
    entitlementsPath: join(dirname(app), 'Postline.entitlements'),
  })
  run(['/usr/bin/codesign', '--verify', '--deep', '--strict', app], stage)
  run([join(helpers, 'clamd'), '--config-file=/dev/null', '--version'], stage)
  run([join(helpers, 'freshclam'), '--config-file=/dev/null', '--version'], stage)
}
