import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fetchCraftRuntime, installedCraftVersion } from '@stacksjs/desktop-build'
import { bundleMacScanner } from './bundle-mac-scanner'
import { verifyAppDeploymentTarget } from './macos-deployment-target'

const root = join(import.meta.dir, '..')
const app = join(root, 'storage/framework/desktop/webview/darwin-arm64/Postline.app')
const signingIdentity = process.env.DESKTOP_SIGNING_IDENTITY || '-'
const version = installedCraftVersion(root)
if (!version) throw new Error('Install the locked Craft SDK before building Postline.')

const runtimeDirectory = await mkdtemp(join(tmpdir(), 'postline-craft-release-'))
try {
  // The dedicated WebView has a lower macOS minimum than the full Craft binary.
  const runtime = await fetchCraftRuntime({ target: 'darwin-arm64', version, profile: 'webview', directory: runtimeDirectory })
  const build = Bun.spawn([process.execPath, 'node_modules/@stacksjs/buddy/dist/cli.js', 'build:desktop', '--target', 'darwin-arm64'], {
    cwd: root,
    env: { ...process.env, CRAFT_BIN_DARWIN_ARM64: runtime.binary, DESKTOP_SIGNING_IDENTITY: signingIdentity },
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (await build.exited !== 0) throw new Error('The Postline desktop build failed.')
  verifyAppDeploymentTarget(app)

  const bundled = join(app, 'Contents', 'MacOS', 'craft-runtime')
  const probe = Bun.spawnSync([bundled, '--version'], { cwd: root, stderr: 'inherit' })
  const firstLine = probe.stdout.toString().split('\n', 1)[0]?.trim()
  if (probe.exitCode !== 0 || firstLine !== `craft version ${version}`)
    throw new Error(`Expected the app to bundle Craft ${version}, got ${firstLine || 'no version'}.`)
  console.log(`Verified bundled Craft ${version}.`)
  await bundleMacScanner(root, app, runtimeDirectory, signingIdentity)
}
finally {
  await rm(runtimeDirectory, { recursive: true, force: true })
}
