/**
 * Build a headless smoke executable with the same Stacks bundle collectors
 * and slim home-app runtime as the Mac app, then run it from a fresh directory.
 */
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { desktopLauncherCompileArgs, renderWebviewEntry } from '@stacksjs/desktop-build'

const root = process.env.POSTLINE_DESKTOP_ROOT ? resolve(process.env.POSTLINE_DESKTOP_ROOT) : join(import.meta.dir, '..')
const [{ default: desktop }, { startClamavFixture }, { collectPostlineDesktopInputs }, { bundleForHomeApp, renderHomeAppWebviewEntry, stageDesktopWebAssets }] = await Promise.all([
  import(join(root, 'config/desktop.ts')),
  import(join(root, 'tests/support/clamav-fixture.ts')),
  import(join(root, 'scripts/desktop-inputs.ts')),
  import(join(root, 'scripts/home-app-bundle.ts')),
])
const contents = join(root, 'storage/framework/desktop/webview/darwin-arm64/Postline.app/Contents')
const appBinary = join(contents, 'MacOS', desktop.webview.appName)
const clamd = join(contents, 'Helpers', 'clamd')
const scratch = mkdtempSync(join(tmpdir(), 'postline-desktop-check-'))
const { appName, appId, window, agent } = desktop.webview

try {
  if (!await Bun.file(appBinary).exists())
    throw new Error('Run bun scripts/build-desktop-release.ts before checking the compiled agent.')
  const hasClamd = await Bun.file(clamd).exists()
  if (!hasClamd && process.env.POSTLINE_SKIP_MAC_SCANNER !== '1')
    throw new Error('Run bun scripts/build-desktop-release.ts before checking the compiled agent.')

  const skipViews = process.argv.includes('--skip-views') || process.env.POSTLINE_SKIP_VIEWS === '1'
  const inputs = await collectPostlineDesktopInputs(root, join(scratch, 'work'), { skipViews })
  const entry = join(scratch, 'entry.ts')
  const manifest = {
    appName,
    appId,
    version: '0.0.0',
    runtime: process.execPath,
    window: { title: appName, ...window },
    startPath: agent.startPath,
    publicPaths: agent.publicPaths,
  }
  const commonEntry = {
    manifest,
    agentEntry: inputs.agentEntry,
    prepareEntry: inputs.prepareEntry,
    ...inputs.appFiles,
    migrations: inputs.migrationFiles,
    databaseFilename: inputs.databaseFilename,
    databaseAuth: inputs.databaseAuth,
    configFiles: inputs.configFiles,
    migrationRunner: inputs.migrationRunner,
    launcherModule: join(root, 'tests/support/desktop-smoke.ts'),
  }

  let outfile: string
  let webRoot: string | undefined

  if (process.env.DESKTOP_RUNTIME === 'bun') {
    writeFileSync(entry, renderWebviewEntry({
      ...commonEntry,
      viewFiles: inputs.viewFiles,
    }))
    outfile = join(scratch, 'postline-check')
    const compile = Bun.spawn([process.execPath, ...desktopLauncherCompileArgs({ entry, outfile })], {
      cwd: root, stdout: 'inherit', stderr: 'inherit',
    })
    if (await compile.exited !== 0) throw new Error('Could not compile the desktop check.')
  }
  else {
    writeFileSync(entry, renderHomeAppWebviewEntry(commonEntry))
    const stageDir = join(scratch, 'app')
    const resourcesDir = join(stageDir, 'resources')
    mkdirSync(resourcesDir, { recursive: true })
    outfile = join(stageDir, 'postline-check')
    const bundleSource = await bundleForHomeApp(entry, outfile, { root })
    writeFileSync(join(resourcesDir, 'launcher.bundle.js'), bundleSource)
    webRoot = join(resourcesDir, 'web')
    stageDesktopWebAssets(inputs.viewFiles, webRoot)
    copyFileSync(appBinary, outfile)
    chmodSync(outfile, 0o755)
    // Developer ID-signed Postline.app binds its signature to the app bundle.
    // Re-sign the temporary standalone copy ad-hoc so macOS AMFI allows running
    // it outside Postline.app while leaving the signed app bundle untouched.
    if (process.platform === 'darwin') {
      const resign = Bun.spawnSync(['codesign', '--force', '--sign', '-', outfile], { stdout: 'ignore', stderr: 'pipe' })
      if (resign.exitCode !== 0)
        throw new Error(`Could not ad-hoc sign temporary desktop-check binary: ${resign.stderr.toString().trim()}`)
    }
  }

  // The launcher sets its own workspace and keys. A checkout's OAuth
  // redirects and other application settings must not leak into the fixture.
  const withBrowser = process.argv.includes('--browser')
  const modes = withBrowser ? ['http', 'browser'] : ['http']
  const scanner = hasClamd
    ? await startClamavFixture(clamd, {
        PATH: '/usr/bin:/bin',
        CVD_CERTS_DIR: join(contents, 'Resources', 'ClamAV', 'certs'),
        LD_LIBRARY_PATH: join(contents, 'Frameworks'),
      })
    : null
  try {
    for (const mode of modes) {
      const run = Bun.spawn([outfile], {
        cwd: scratch,
        env: {
          PATH: process.env.PATH,
          ...(scanner ? { CLAMD_SOCKET: scanner.socket } : {}),
          ...(webRoot ? { POSTLINE_WEB_ROOT: webRoot } : {}),
          POSTLINE_SMOKE_MODE: mode,
          ...(withBrowser && { POSTLINE_SMOKE_CRAFT: join(contents, 'MacOS', 'craft-runtime') }),
          POSTLINE_SMOKE_LOCALE: process.env.POSTLINE_WORKSPACE_LOCALE === 'es' ? 'es' : 'en',
        },
        stdout: 'inherit', stderr: 'inherit',
      })
      if (await run.exited !== 0) throw new Error(`The compiled desktop ${mode} check failed.`)
    }
  }
  finally {
    await scanner?.stop()
  }
}
finally {
  rmSync(scratch, { recursive: true, force: true })
}
