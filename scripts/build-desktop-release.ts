import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import process from 'node:process'
import {
  assembleWebviewMacosApp,
  describeBuildArtifact,
  fetchCraftRuntime,
  hostDesktopTarget,
  installedCraftVersion,
  mergeBuildRecord,
  probeCraftFlags,
  resignWebviewMacosApp,
  signingIdentityNote,
  webviewManifest,
} from '@stacksjs/desktop-build'
import { bundleMacScanner } from './bundle-mac-scanner'
import { collectPostlineDesktopInputs } from './desktop-inputs'
import {
  bundleForHomeApp,
  renderHomeAppWebviewEntry,
  resolveHomeAppRuntime,
  stageDesktopWebAssets,
} from './home-app-bundle'
import { verifyAppDeploymentTarget } from './macos-deployment-target'

const root = join(import.meta.dir, '..')
const target = 'darwin-arm64'
const app = join(root, `storage/framework/desktop/webview/${target}/Postline.app`)
const signingIdentity = process.env.DESKTOP_SIGNING_IDENTITY || '-'
const version = installedCraftVersion(root)
if (!version) throw new Error('Install the locked Craft SDK before building Postline.')

const skipViews = process.argv.includes('--skip-views')
const runtimeDirectory = await mkdtemp(join(tmpdir(), 'postline-craft-release-'))
const craftDirectory = signingIdentity === '-'
  ? join(root, 'storage/framework/cache/craft', version, target)
  : runtimeDirectory
try {
  // The dedicated WebView has a lower macOS minimum than the full Craft binary.
  const runtime = await fetchCraftRuntime({ target, version, profile: 'webview', directory: craftDirectory })

  if (process.env.DESKTOP_RUNTIME === 'bun') {
    const build = Bun.spawn([process.execPath, 'node_modules/@stacksjs/buddy/dist/cli.js', 'build:desktop', '--target', target], {
      cwd: root,
      env: { ...process.env, CRAFT_BIN_DARWIN_ARM64: runtime.binary, DESKTOP_SIGNING_IDENTITY: signingIdentity },
      stdout: 'inherit',
      stderr: 'inherit',
    })
    if (await build.exited !== 0) throw new Error('The Postline desktop build failed.')
  }
  else {
    const output = join(root, 'storage/framework/desktop/webview')
    const work = join(output, '.build')
    const targetDir = join(output, target)
    const inputs = await collectPostlineDesktopInputs(root, work, { skipViews })
    const homeAppBinary = await resolveHomeAppRuntime(target, { root })

    const entryPath = join(work, `home-app-entry-${target}.ts`)
    writeFileSync(entryPath, renderHomeAppWebviewEntry({
      manifest: webviewManifest(inputs.config, {
        runtime: 'beside',
        runtimeFlags: probeCraftFlags(runtime.binary),
        sourceRevision: inputs.sourceRevision,
      }),
      agentEntry: inputs.agentEntry,
      prepareEntry: inputs.prepareEntry,
      databaseFilename: inputs.databaseFilename,
      databaseAuth: inputs.databaseAuth,
      ...inputs.appFiles,
      ...(inputs.migrationFiles ? { migrations: inputs.migrationFiles } : {}),
      ...(inputs.configFiles ? { configFiles: inputs.configFiles } : {}),
      migrationRunner: inputs.migrationRunner,
    }))

    console.log(`[darwin-arm64] bundling launcher for slim Home runtime (${basename(homeAppBinary)})`)
    const bundleSource = await bundleForHomeApp(
      entryPath,
      join(app, 'Contents', 'MacOS', inputs.config.executable),
      { root },
    )

    rmSync(targetDir, { recursive: true, force: true })
    mkdirSync(targetDir, { recursive: true })
    const assembled = assembleWebviewMacosApp({
      config: inputs.config,
      root,
      agent: homeAppBinary,
      runtime: runtime.binary,
      output: targetDir,
      signingIdentity,
    })

    const resources = join(assembled.appPath, 'Contents', 'Resources')
    const bundlePath = join(resources, 'launcher.bundle.js')
    writeFileSync(bundlePath, bundleSource)
    const stagedWeb = stageDesktopWebAssets(inputs.viewFiles, join(resources, 'web'))
    resignWebviewMacosApp({
      appPath: assembled.appPath,
      config: inputs.config,
      signingIdentity,
      entitlementsPath: assembled.entitlementsPath,
    })

    const runtimeSizeMb = (statSync(join(assembled.appPath, 'Contents', 'MacOS', inputs.config.executable)).size / 1e6).toFixed(2)
    const bundleSizeMb = (statSync(bundlePath).size / 1e6).toFixed(2)
    const webSizeMb = (stagedWeb.totalBytes / 1e6).toFixed(2)
    console.log(`[darwin-arm64] staged ${inputs.config.executable} (${runtimeSizeMb} MB) + launcher.bundle.js (${bundleSizeMb} MB) + ${stagedWeb.count} web files (${webSizeMb} MB)`)

    const recordFile = join(output, 'build.json')
    let earlier: Parameters<typeof mergeBuildRecord>[0] = null
    try {
      const parsed = existsSync(recordFile) ? JSON.parse(readFileSync(recordFile, 'utf8')) : null
      earlier = parsed && Array.isArray(parsed.targets) ? parsed : null
    }
    catch {
      earlier = null
    }
    const note = signingIdentityNote(signingIdentity, Boolean(process.env.DESKTOP_SIGNING_IDENTITY))
    const { record } = mergeBuildRecord(earlier, {
      appName: inputs.config.appName,
      appId: inputs.config.appId,
      version: inputs.config.version,
      sourceRevision: inputs.sourceRevision ?? null,
      builtOn: hostDesktopTarget(),
      bun: Bun.version,
    }, [{
      target,
      directory: relative(output, targetDir),
      artifacts: [describeBuildArtifact(targetDir, basename(assembled.appPath))],
      ...(note ? { remaining: note } : {}),
    }])
    writeFileSync(recordFile, `${JSON.stringify(record, null, 2)}\n`)
  }

  verifyAppDeploymentTarget(app)

  const bundled = join(app, 'Contents', 'MacOS', 'craft-runtime')
  const probe = Bun.spawnSync([bundled, '--version'], { cwd: root, stderr: 'inherit' })
  const firstLine = probe.stdout.toString().split('\n', 1)[0]?.trim()
  if (probe.exitCode !== 0 || firstLine !== `craft version ${version}`)
    throw new Error(`Expected the app to bundle Craft ${version}, got ${firstLine || 'no version'}.`)
  console.log(`Verified bundled Craft ${version}.`)

  if (process.env.POSTLINE_SKIP_MAC_SCANNER === '1') {
    console.log('Skipped bundling macOS malware scanner (POSTLINE_SKIP_MAC_SCANNER=1).')
  }
  else {
    await bundleMacScanner(root, app, runtimeDirectory, signingIdentity)
  }

  // Re-verify every Mach-O binary (launcher, Craft WebView, and bundled helpers)
  // against LSMinimumSystemVersion and system-only library linkage (#287).
  verifyAppDeploymentTarget(app)

  // Re-record Postline.app artifact digest after scanner bundling so build.json stays exact.
  const output = resolve(root, 'storage/framework/desktop/webview')
  const recordFile = join(output, 'build.json')
  if (existsSync(recordFile)) {
    const parsed = JSON.parse(readFileSync(recordFile, 'utf8')) as { targets?: Array<{ target: string, directory: string, artifacts: unknown[] }> }
    const entry = parsed.targets?.find(item => item.target === target)
    if (entry) {
      entry.artifacts = [describeBuildArtifact(join(output, entry.directory), basename(app))]
      writeFileSync(recordFile, `${JSON.stringify(parsed, null, 2)}\n`)
    }
  }
}
finally {
  await rm(runtimeDirectory, { recursive: true, force: true })
}
