#!/usr/bin/env bun
/**
 * Assemble the minimal Linux x64 desktop bundle for Postline using Home's
 * slim `home-app` runtime (~8.4 MB) and Craft WebKitGTK runtime.
 *
 * Layout:
 *   Postline/
 *     Postline                     slim home-app runtime
 *     craft-runtime                Craft WebKitGTK host
 *     Postline.desktop             FreeDesktop application entry
 *     icon.svg                     application icon
 *     resources/launcher.bundle.js minified launcher + agent bundle
 *     resources/web/               prerendered views, client scripts, web-manifest.json
 *
 * Packaged as `storage/framework/desktop-linux/Postline-<version>-linux-x64.tar.gz`.
 */
import { Buffer } from 'node:buffer'
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import process from 'node:process'
import {
  fetchCraftRuntime,
  installedCraftVersion,
  probeCraftFlags,
  webviewManifest,
} from '@stacksjs/desktop-build'
import { collectPostlineDesktopInputs } from './desktop-inputs'
import {
  bundleForHomeApp,
  renderHomeAppWebviewEntry,
  resolveHomeAppRuntime,
  stageDesktopWebAssets,
} from './home-app-bundle'

const root = process.env.POSTLINE_DESKTOP_ROOT ? resolve(process.env.POSTLINE_DESKTOP_ROOT) : join(import.meta.dir, '..')
const skipViews = process.argv.includes('--skip-views')
const craftVersion = installedCraftVersion(root)
if (!craftVersion) throw new Error('Install the locked Craft SDK before building Postline for Linux.')

const outDir = join(root, 'storage/framework/desktop-linux')
const workDir = join(outDir, '.build')
const runtimeDirectory = await mkdtemp(join(tmpdir(), 'postline-craft-linux-'))

try {
  const inputs = await collectPostlineDesktopInputs(root, workDir, { skipViews })
  const appName = inputs.config.appName
  const version = inputs.config.version
  const stageDir = join(outDir, appName)
  const resourcesDir = join(stageDir, 'resources')

  console.log(`[linux-x64] building ${appName} ${version}`)

  const craftRuntime = await fetchCraftRuntime({
    target: 'linux-x64',
    version: craftVersion,
    directory: runtimeDirectory,
    onFetch: url => console.log(`[linux-x64] fetching ${url}`),
  })

  const supportedWindowArgs = inputs.config.window.arguments?.length
    ? probeCraftFlags(craftRuntime.binary, inputs.config.window.arguments)
    : undefined
  const linuxConfig = {
    ...inputs.config,
    window: {
      ...inputs.config.window,
      arguments: supportedWindowArgs,
    },
  }

  const entryPath = join(workDir, 'home-app-entry-linux-x64.ts')
  writeFileSync(entryPath, renderHomeAppWebviewEntry({
    manifest: webviewManifest(linuxConfig, {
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

  const homeAppBinary = await resolveHomeAppRuntime('linux-x64', { root })
  const launcherOut = join(stageDir, inputs.config.executable)
  console.log(`[linux-x64] bundling launcher for slim Home runtime (${basename(homeAppBinary)})`)
  const bundleSource = await bundleForHomeApp(entryPath, launcherOut, { root })

  rmSync(stageDir, { recursive: true, force: true })
  mkdirSync(resourcesDir, { recursive: true })

  copyFileSync(homeAppBinary, launcherOut)
  chmodSync(launcherOut, 0o755)
  writeFileSync(join(resourcesDir, 'launcher.bundle.js'), bundleSource)

  const stagedWeb = stageDesktopWebAssets(inputs.viewFiles, join(resourcesDir, 'web'))

  const craftOut = join(stageDir, 'craft-runtime')
  copyFileSync(craftRuntime.binary, craftOut)
  chmodSync(craftOut, 0o755)

  const iconSrc = join(root, 'app/Desktop/icon.svg')
  if (existsSync(iconSrc))
    copyFileSync(iconSrc, join(stageDir, 'icon.svg'))

  writeFileSync(join(stageDir, `${appName}.desktop`), [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${appName}`,
    `Comment=${inputs.config.description || 'Write once, publish to every network.'}`,
    `Exec=${inputs.config.executable}`,
    'Icon=icon.svg',
    'Terminal=false',
    'Categories=Network;Utility;',
    '',
  ].join('\n'))

  for (const required of [
    launcherOut,
    craftOut,
    join(stageDir, `${appName}.desktop`),
    join(resourcesDir, 'launcher.bundle.js'),
    stagedWeb.manifestPath,
  ]) {
    if (!existsSync(required))
      throw new Error(`Missing required Linux bundle file: ${required}`)
  }

  const archivePath = join(outDir, `${appName}-${version}-linux-x64.tar.gz`)
  rmSync(archivePath, { force: true })
  const tar = Bun.spawnSync(['tar', '-czf', resolve(archivePath), '-C', outDir, appName], {
    cwd: root,
    env: { ...process.env, GZIP: '-9' },
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (tar.exitCode !== 0)
    throw new Error(`tar failed with exit code ${tar.exitCode}`)

  const runtimeMb = (statSync(launcherOut).size / 1e6).toFixed(2)
  const bundleMb = (Buffer.byteLength(bundleSource) / 1e6).toFixed(2)
  const craftMb = (statSync(craftOut).size / 1e6).toFixed(2)
  const archiveMb = (statSync(archivePath).size / 1e6).toFixed(2)
  console.log(`[linux-x64] staged ${basename(launcherOut)} (${runtimeMb} MB) + craft-runtime (${craftMb} MB) + launcher.bundle.js (${bundleMb} MB) + ${stagedWeb.count} web files`)
  console.log(`[linux-x64] packaged ${relative(root, archivePath)} (${archiveMb} MB)`)
}
finally {
  await rm(runtimeDirectory, { recursive: true, force: true })
}
