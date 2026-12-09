import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, cp, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { codesignArgs } from '@stacksjs/desktop-build'
import { loadWebviewDesktop, resignWebviewMacosApp, WEBVIEW_DEFAULTS } from '@stacksjs/desktop-build/webview-app'
import { verifyDeploymentTarget } from './macos-deployment-target'

export const ZAV_VERSION = '0.5.4'
export const ZAV_TAG = `v${ZAV_VERSION}`
export const ZAV_REPO = 'zig-utils/zig-anti-virus'
export const ZAV_ASSET = 'zav-scanner-darwin-arm64.tar.gz'
export const ZAV_URL = `https://github.com/${ZAV_REPO}/releases/download/${ZAV_TAG}/${ZAV_ASSET}`
export const ZAV_SHA256 = '6bc4fca79e0c7ecffe8b0ed6152d65b509235aa31c929f15b1aeea6a6fad3b9f'

const scannerCachePath = 'storage/framework/cache/mac-scanner'

async function macMinimum(root: string) {
  const config = await loadWebviewDesktop(root)
  if (!config) throw new Error('The desktop signing configuration is missing.')
  return { config, minimum: config.macos?.minimumSystemVersion ?? WEBVIEW_DEFAULTS.minimumSystemVersion }
}

function run(command: string[], cwd: string): string {
  const result = Bun.spawnSync(command, { cwd, stdout: 'pipe', stderr: 'pipe' })
  if (result.exitCode !== 0)
    throw new Error(`${command.join(' ')} failed: ${result.stderr.toString().trim() || result.stdout.toString().trim()}`)
  return result.stdout.toString()
}

async function sha256File(filePath: string): Promise<string> {
  const bytes = await Bun.file(filePath).bytes()
  return createHash('sha256').update(bytes).digest('hex')
}

function verifyMacBinary(binary: string, minimum: string): void {
  const arch = Bun.spawnSync(['/usr/bin/lipo', binary, '-verify_arch', 'arm64'])
  if (arch.exitCode !== 0)
    throw new Error(`Expected an arm64 Mach-O binary at ${binary}.`)

  verifyDeploymentTarget(binary, minimum, ['/usr/bin/vtool', '-arch', 'arm64', '-show-build', binary])

  const otool = Bun.spawnSync(['/usr/bin/otool', '-L', binary], { stdout: 'pipe', stderr: 'pipe' })
  if (otool.exitCode !== 0)
    throw new Error(`Could not inspect linked libraries for ${binary}.`)

  const dependencies = otool.stdout.toString().split('\n').slice(1)
    .map(line => line.trim().split(' (', 1)[0]?.trim())
    .filter((entry): entry is string => Boolean(entry))

  for (const dependency of dependencies) {
    if (!dependency.startsWith('/usr/lib/') && !dependency.startsWith('/System/Library/'))
      throw new Error(`Unexpected non-system library dependency in ${binary}: ${dependency}`)
  }
}

async function resolveZavBinary(root: string, stage: string): Promise<string> {
  const override = process.env.POSTLINE_MAC_SCANNER_BIN?.trim()
  if (override) {
    const resolved = resolve(override)
    if (!existsSync(resolved))
      throw new Error(`Configured macOS scanner binary does not exist: ${resolved}`)
    return resolved
  }

  const cacheDir = join(root, scannerCachePath, ZAV_TAG)
  const cachedTarball = join(cacheDir, ZAV_ASSET)
  const cachedBinary = join(cacheDir, 'zav')

  if (existsSync(cachedTarball) && existsSync(cachedBinary)) {
    const actual = await sha256File(cachedTarball)
    if (actual === ZAV_SHA256) {
      await chmod(cachedBinary, 0o755)
      return cachedBinary
    }
    await rm(cachedTarball, { force: true })
    await rm(cachedBinary, { force: true })
  }

  await mkdir(cacheDir, { recursive: true })
  const response = await fetch(ZAV_URL, { redirect: 'follow' })
  if (!response.ok)
    throw new Error(`Could not download ${ZAV_URL}: HTTP ${response.status}`)

  const bytes = new Uint8Array(await response.arrayBuffer())
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== ZAV_SHA256)
    throw new Error(`SHA-256 mismatch for ${ZAV_URL}: expected ${ZAV_SHA256}, got ${actual}`)

  const extractDir = await mkdtemp(join(stage, 'zav-extract-'))
  try {
    const tmpTarball = join(extractDir, ZAV_ASSET)
    await Bun.write(tmpTarball, bytes)
    run(['/usr/bin/tar', '-xzf', tmpTarball, '-C', extractDir], stage)
    const extracted = join(extractDir, 'zav')
    if (!existsSync(extracted))
      throw new Error(`Archive ${ZAV_ASSET} did not contain a zav executable.`)
    await chmod(extracted, 0o755)

    const stagedTarball = `${cachedTarball}.${process.pid}.tmp`
    const stagedBinary = `${cachedBinary}.${process.pid}.tmp`
    await Bun.write(stagedTarball, bytes)
    await cp(extracted, stagedBinary)
    await chmod(stagedBinary, 0o755)
    await rename(stagedTarball, cachedTarball)
    await rename(stagedBinary, cachedBinary)
    return cachedBinary
  }
  finally {
    await rm(extractDir, { recursive: true, force: true })
  }
}

export async function bundleMacScanner(root: string, app: string, stage: string, signingIdentity: string): Promise<void> {
  const { config, minimum } = await macMinimum(root)
  const contents = join(app, 'Contents')
  const helpers = join(contents, 'Helpers')
  await mkdir(helpers, { recursive: true })

  // Remove any legacy ClamAV artifacts if updating an existing .app directory.
  await rm(join(contents, 'Frameworks'), { recursive: true, force: true })
  await rm(join(contents, 'Resources', 'ClamAV'), { recursive: true, force: true })
  await rm(join(helpers, 'clamd'), { force: true })
  await rm(join(helpers, 'freshclam'), { force: true })

  const sourceBinary = await resolveZavBinary(root, stage)
  const targetBinary = join(helpers, 'zav')
  await cp(sourceBinary, targetBinary)
  await chmod(targetBinary, 0o755)

  verifyMacBinary(targetBinary, minimum)

  const sign = signingIdentity === '-'
    ? ['/usr/bin/codesign', '--force', '--sign', '-', targetBinary]
    : codesignArgs({ identity: signingIdentity, target: targetBinary })
  run(sign, stage)

  resignWebviewMacosApp({
    appPath: app,
    config,
    signingIdentity,
    entitlementsPath: join(dirname(app), 'Postline.entitlements'),
  })
  run(['/usr/bin/codesign', '--verify', '--deep', '--strict', app], stage)

  const cliVersion = run([targetBinary, '--version'], stage).trim()
  const daemonVersion = run([targetBinary, 'daemon', '--version'], stage).trim()
  if (!cliVersion || !daemonVersion.startsWith('zavd '))
    throw new Error(`Bundled zav verification failed (cli="${cliVersion}", daemon="${daemonVersion}").`)

  const sizeMb = ((await Bun.file(targetBinary).size) / 1e6).toFixed(2)
  console.log(`Bundled macOS zav scanner (${sizeMb} MB, ${daemonVersion}).`)
}

if (import.meta.main) {
  console.log(`key=postline-mac-scanner-${ZAV_TAG}-${ZAV_SHA256.slice(0, 12)}`)
  console.log(`path=${scannerCachePath}/${ZAV_TAG}`)
}
