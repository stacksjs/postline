/**
 * Build a headless smoke executable with the same Stacks bundle collectors
 * and runtime launcher as the Mac app, then run it from a fresh directory.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { appBundleFiles, appClientScripts, appConfigFiles, appMigrationFiles } from '@stacksjs/actions/build/macos-native'
import { spawnOwnedProcess } from '@stacksjs/cli/owned-process'
import { collectViewFiles, desktopLauncherCompileArgs, renderWebviewEntry } from '@stacksjs/desktop-build'
import { configureMalware, health, scan } from '@stacksjs/malware'
import desktop from '../config/desktop'

const root = join(import.meta.dir, '..')
const contents = join(root, 'storage/framework/desktop/webview/darwin-arm64/Postline.app/Contents')
const clamd = join(contents, 'Helpers', 'clamd')
const scratch = mkdtempSync(join(tmpdir(), 'postline-desktop-check-'))
const { appName, appId, window, agent } = desktop.webview

async function checkWithScanner(run: (socket: string) => Promise<void>): Promise<void> {
  // The Unix socket must fit Darwin's path limit. The private database keeps
  // this check repeatable without downloading definitions onto the runner.
  const directory = mkdtempSync('/tmp/postline-desktop-av-')
  const socket = join(directory, 'clamd.sock')
  const config = join(directory, 'clamd.conf')
  const database = join(directory, 'definitions')
  try {
    mkdirSync(database, { mode: 0o700 })
    const marker = Buffer.from('postline scanner acceptance fixture\n')
    const signature = 'Postline.Scanner.Smoke'
    const hash = createHash('md5').update(marker).digest('hex')
    writeFileSync(join(database, 'postline.hdb'), `${hash}:${marker.length}:${signature}\n`)
    writeFileSync(config, [
      'Foreground yes',
      `DatabaseDirectory ${database}`,
      `LocalSocket ${socket}`,
      'LocalSocketMode 0600',
      `TemporaryDirectory ${directory}`,
      '',
    ].join('\n'))
    const scanner = spawnOwnedProcess([clamd, `--config-file=${config}`], {
      cwd: directory,
      env: {
        PATH: '/usr/bin:/bin',
        CVD_CERTS_DIR: join(contents, 'Resources', 'ClamAV', 'certs'),
        LD_LIBRARY_PATH: join(contents, 'Frameworks'),
      },
      stdout: 'inherit', stderr: 'inherit',
    })
    try {
      await scanner.started
      let exit: { code: number | null } | undefined
      void scanner.exited.then((result) => { exit = result })
      configureMalware({ driver: 'clamd', clamd: { socket }, failClosed: true })
      const deadline = Date.now() + 15_000
      while (!(await health()).ok) {
        if (exit) throw new Error(`The bundled ClamAV scanner exited with status ${exit.code}.`)
        if (Date.now() >= deadline) throw new Error('The bundled ClamAV scanner did not become ready.')
        await Bun.sleep(100)
      }
      const clean = await scan(Buffer.from('clean Postline test attachment'))
      const flagged = await scan(marker)
      if (clean.verdict !== 'clean' || flagged.verdict !== 'infected' || flagged.signature !== `${signature}.UNOFFICIAL`)
        throw new Error('The bundled ClamAV scanner did not classify the desktop test fixtures as expected.')
      await run(socket)
    }
    finally {
      await scanner.stop()
    }
  }
  finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

try {
  if (!await Bun.file(clamd).exists()) throw new Error('Run bun scripts/build-desktop-release.ts before checking the compiled agent.')
  const agentEntry = join(root, agent.entry)
  const views = join(scratch, 'views')
  const buildViews = Bun.spawn([process.execPath, 'app/Desktop/build-views.ts'], {
    cwd: root, env: { ...process.env, DESKTOP_VIEWS_OUT: views }, stdout: 'inherit', stderr: 'inherit',
  })
  if (await buildViews.exited !== 0) throw new Error('Could not build the bundled desktop views.')
  const [app, scripts, migrations] = await Promise.all([
    appBundleFiles(root, [agentEntry]),
    appClientScripts(root, join(scratch, 'client-scripts')),
    appMigrationFiles(root),
  ])
  const entry = join(scratch, 'entry.ts')
  writeFileSync(entry, renderWebviewEntry({
    manifest: {
      appName,
      appId,
      version: '0.0.0',
      runtime: process.execPath,
      window: { title: appName, ...window },
      startPath: agent.startPath,
      publicPaths: agent.publicPaths,
    },
    agentEntry,
    prepareEntry: join(root, agent.prepare),
    ...app,
    viewFiles: { ...collectViewFiles(views), ...scripts },
    migrations,
    databaseFilename: agent.database.filename,
    configFiles: appConfigFiles(root),
    migrationRunner: fileURLToPath(import.meta.resolve('@stacksjs/database/compiled-migrations')),
    launcherModule: join(root, 'tests/support/desktop-smoke.ts'),
  }))

  const outfile = join(scratch, 'postline-check')
  const compile = Bun.spawn([process.execPath, ...desktopLauncherCompileArgs({ entry, outfile })], {
    cwd: root, stdout: 'inherit', stderr: 'inherit',
  })
  if (await compile.exited !== 0) throw new Error('Could not compile the desktop check.')
  // The launcher sets its own workspace and keys. A checkout's OAuth
  // redirects and other application settings must not leak into the fixture.
  const withBrowser = process.argv.includes('--browser')
  const modes = withBrowser ? ['http', 'browser'] : ['http']
  await checkWithScanner(async (socket) => {
    for (const mode of modes) {
      const run = Bun.spawn([outfile], {
        cwd: scratch,
        env: {
          PATH: process.env.PATH,
          CLAMD_SOCKET: socket,
          POSTLINE_SMOKE_MODE: mode,
          ...(withBrowser && { POSTLINE_SMOKE_CRAFT: join(contents, 'MacOS', 'craft-runtime') }),
          POSTLINE_SMOKE_LOCALE: process.env.POSTLINE_WORKSPACE_LOCALE === 'es' ? 'es' : 'en',
        },
        stdout: 'inherit', stderr: 'inherit',
      })
      if (await run.exited !== 0) throw new Error(`The compiled desktop ${mode} check failed.`)
    }
  })
}
finally {
  rmSync(scratch, { recursive: true, force: true })
}
