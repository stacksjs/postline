#!/usr/bin/env bun
/**
 * Assemble the minimal Windows x64 desktop bundle for Postline using Home's
 * slim `home-app` runtime (~7.7 MB) and Craft WebView2 runtime.
 *
 * Layout:
 *   Postline/
 *     Postline.exe                 slim home-app runtime (PE GUI subsystem)
 *     craft-runtime.exe            Craft WebView2 host
 *     WebView2Loader.dll           WebView2 loader companion
 *     resources/launcher.bundle.js minified launcher + agent bundle
 *     resources/web/               prerendered views, client scripts, web-manifest.json
 *
 * Packaged as `storage/framework/desktop-windows/Postline-<version>-windows-x64.zip`.
 */
import { Buffer } from 'node:buffer'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import process from 'node:process'
import {
  fetchCraftRuntime,
  installedCraftVersion,
  probeCraftFlags,
  webviewManifest,
  windowsRuntimeCompanions,
} from '@stacksjs/desktop-build'
import { collectPostlineDesktopInputs } from './desktop-inputs'
import {
  bundleForHomeApp,
  patchPeSubsystemGui,
  renderHomeAppWebviewEntry,
  resolveHomeAppRuntime,
  stageDesktopWebAssets,
} from './home-app-bundle'

const root = process.env.POSTLINE_DESKTOP_ROOT ? resolve(process.env.POSTLINE_DESKTOP_ROOT) : join(import.meta.dir, '..')
const skipViews = process.argv.includes('--skip-views')
const craftVersion = installedCraftVersion(root)
if (!craftVersion) throw new Error('Install the locked Craft SDK before building Postline for Windows.')

function zipDirectory(sourceDir: string, archivePath: string): void {
  rmSync(archivePath, { force: true })
  const resolvedArchive = resolve(archivePath)
  const parentDir = join(sourceDir, '..')
  const folderName = basename(sourceDir)
  if (process.platform === 'win32') {
    // Prefer 7-Zip max Deflate (-mx=9) when available (pre-installed on GitHub
    // Actions windows-latest); it produces noticeably smaller .zip archives than
    // .NET's Compress-Archive DeflateStream.
    const sevenZip = Bun.which('7z')
    if (sevenZip) {
      const result = Bun.spawnSync([sevenZip, 'a', '-tzip', '-mx=9', '-bso0', '-bsp0', resolvedArchive, folderName], {
        cwd: parentDir,
        stdout: 'inherit',
        stderr: 'inherit',
      })
      if (result.exitCode === 0) return
      rmSync(resolvedArchive, { force: true })
    }
    const result = Bun.spawnSync([
      'powershell.exe',
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Compress-Archive -Path '${sourceDir}' -DestinationPath '${resolvedArchive}' -CompressionLevel Optimal -Force`,
    ], { cwd: root, stdout: 'inherit', stderr: 'inherit' })
    if (result.exitCode !== 0)
      throw new Error(`Compress-Archive failed with exit code ${result.exitCode}`)
    return
  }
  const result = Bun.spawnSync(['zip', '-r', '-9', '-q', resolvedArchive, folderName], {
    cwd: parentDir,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (result.exitCode !== 0)
    throw new Error(`zip failed with exit code ${result.exitCode}`)
}

const outDir = join(root, 'storage/framework/desktop-windows')
const workDir = join(outDir, '.build')
const craftDirectory = join(root, 'storage/framework/cache/craft', craftVersion, 'win32-x64')

const inputs = await collectPostlineDesktopInputs(root, workDir, { skipViews })
const appName = inputs.config.appName
const version = inputs.config.version
const stageDir = join(outDir, appName)
const resourcesDir = join(stageDir, 'resources')

console.log(`[windows-x64] building ${appName} ${version}`)

const craftRuntime = await fetchCraftRuntime({
  target: 'win32-x64',
  version: craftVersion,
  profile: 'webview',
  directory: craftDirectory,
  onFetch: url => console.log(`[windows-x64] fetching ${url}`),
})
const companions = windowsRuntimeCompanions(craftRuntime.binary)
if (!companions.some(file => basename(file).toLowerCase() === 'webview2loader.dll'))
  throw new Error(`Craft ${craftVersion} Windows archive is missing WebView2Loader.dll.`)

const supportedWindowArgs = inputs.config.window.arguments?.length
  ? probeCraftFlags(craftRuntime.binary, inputs.config.window.arguments)
  : undefined
const winConfig = {
  ...inputs.config,
  window: {
    ...inputs.config.window,
    arguments: supportedWindowArgs,
  },
}

const entryPath = join(workDir, 'home-app-entry-windows-x64.ts')
writeFileSync(entryPath, renderHomeAppWebviewEntry({
  manifest: webviewManifest(winConfig, {
    platform: 'win32',
    runtime: 'beside',
    runtimeFlags: probeCraftFlags(craftRuntime.binary),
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

const homeAppBinary = await resolveHomeAppRuntime('windows-x64', { root })
const launcherOut = join(stageDir, `${inputs.config.executable}.exe`)
console.log(`[windows-x64] bundling launcher for slim Home runtime (${basename(homeAppBinary)})`)
const bundleSource = await bundleForHomeApp(entryPath, launcherOut, { root })

rmSync(stageDir, { recursive: true, force: true })
mkdirSync(resourcesDir, { recursive: true })

// Patch PE subsystem to Windows GUI so opening Postline.exe never flashes a console window.
const runtimeBytes = Buffer.from(readFileSync(homeAppBinary))
if (!patchPeSubsystemGui(runtimeBytes))
  throw new Error(`Could not patch PE GUI subsystem on ${homeAppBinary}`)
writeFileSync(launcherOut, runtimeBytes)
writeFileSync(join(resourcesDir, 'launcher.bundle.js'), bundleSource)

const stagedWeb = stageDesktopWebAssets(inputs.viewFiles, join(resourcesDir, 'web'))

const craftOut = join(stageDir, 'craft-runtime.exe')
copyFileSync(craftRuntime.binary, craftOut)
for (const companion of companions)
  copyFileSync(companion, join(stageDir, basename(companion)))

for (const required of [
  launcherOut,
  craftOut,
  join(stageDir, 'WebView2Loader.dll'),
  join(resourcesDir, 'launcher.bundle.js'),
  stagedWeb.manifestPath,
]) {
  if (!existsSync(required))
    throw new Error(`Missing required Windows bundle file: ${required}`)
}

const archivePath = join(outDir, `${appName}-${version}-windows-x64.zip`)
zipDirectory(stageDir, archivePath)

const runtimeMb = (statSync(launcherOut).size / 1e6).toFixed(2)
const bundleMb = (Buffer.byteLength(bundleSource) / 1e6).toFixed(2)
const craftMb = (statSync(craftOut).size / 1e6).toFixed(2)
const archiveMb = (statSync(archivePath).size / 1e6).toFixed(2)
console.log(`[windows-x64] staged ${basename(launcherOut)} (${runtimeMb} MB) + craft-runtime.exe (${craftMb} MB) + launcher.bundle.js (${bundleMb} MB) + ${stagedWeb.count} web files`)
console.log(`[windows-x64] packaged ${relative(root, archivePath)} (${archiveMb} MB)`)
