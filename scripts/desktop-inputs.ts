import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { appBundleFiles, appClientScripts, appConfigFiles, appMigrationFiles } from '@stacksjs/actions/build/macos-native'
import {
  collectViewFiles,
  loadWebviewDesktop,
  validateWebviewDesktop,
  webviewAgentEntry,
} from '@stacksjs/desktop-build'

export interface PostlineDesktopInputs {
  readonly config: NonNullable<Awaited<ReturnType<typeof loadWebviewDesktop>>>
  readonly agentEntry: string | undefined
  readonly prepareEntry: string | undefined
  readonly appFiles: Awaited<ReturnType<typeof appBundleFiles>> | undefined
  readonly migrationFiles: Awaited<ReturnType<typeof appMigrationFiles>> | undefined
  readonly configFiles: ReturnType<typeof appConfigFiles> | undefined
  readonly viewFiles: Record<string, string>
  readonly migrationRunner: string
  readonly databaseFilename: string | undefined
  readonly databaseAuth: boolean | undefined
  readonly sourceRevision: string | undefined
}

export async function collectPostlineDesktopInputs(
  root: string,
  workDir: string,
  options: { skipViews?: boolean, viewsDir?: string } = {},
): Promise<PostlineDesktopInputs> {
  const pkg = existsSync(join(root, 'package.json'))
    ? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: string }
    : {}
  const config = await loadWebviewDesktop(root, pkg.version)
  if (!config) throw new Error('config/desktop.ts has no webview section.')

  const problems = validateWebviewDesktop(config)
  if (problems.length)
    throw new Error(`config/desktop.ts cannot build:\n${problems.map(problem => `  - ${problem}`).join('\n')}`)

  mkdirSync(workDir, { recursive: true })
  const agentEntry = webviewAgentEntry(root, config.agent.entry)
  const prepareEntry = config.agent.prepare ? resolve(root, config.agent.prepare) : undefined
  if (prepareEntry && !existsSync(prepareEntry))
    throw new Error(`desktop.webview.agent.prepare does not exist: ${prepareEntry}`)

  const builtViews = options.viewsDir ?? join(root, 'storage/framework/desktop/.build/views')
  const skipViews = Boolean(options.skipViews || process.env.POSTLINE_SKIP_VIEWS === '1')
  if (!skipViews || !existsSync(join(builtViews, 'composer.html'))) {
    rmSync(builtViews, { recursive: true, force: true })
    const buildViews = Bun.spawn([process.execPath, join(root, 'app/Desktop/build-views.ts')], {
      cwd: root,
      env: { ...process.env, DESKTOP_VIEWS_OUT: builtViews },
      stdout: 'inherit',
      stderr: 'inherit',
    })
    if (await buildViews.exited !== 0)
      throw new Error('app/Desktop/build-views.ts failed.')
  }

  const runMigrationCommand = (command: readonly string[], env: Record<string, string | undefined>) => {
    const executable = command[0]
    const resolvedCommand = process.platform === 'win32' && (executable === './buddy' || executable === 'buddy')
      ? [process.execPath, join(root, 'node_modules/@stacksjs/buddy/dist/cli.js'), ...command.slice(1)]
      : [...command]
    const result = Bun.spawnSync(resolvedCommand, { cwd: root, env, stdout: 'pipe', stderr: 'pipe' })
    return {
      exitCode: result.exitCode ?? 1,
      output: `${result.stderr.toString()}${result.stdout.toString()}`,
    }
  }

  const [appFiles, clientScripts, migrationFiles] = await Promise.all([
    config.agent.appRoutes ? appBundleFiles(root, agentEntry ? [agentEntry] : []) : Promise.resolve(undefined),
    appClientScripts(root, join(workDir, 'client-scripts')),
    config.agent.database ? appMigrationFiles(root, runMigrationCommand) : Promise.resolve(undefined),
  ])

  const configFiles = config.agent.config ? appConfigFiles(root) : undefined
  const viewFiles: Record<string, string> = { ...collectViewFiles(builtViews) }
  for (const [url, file] of Object.entries(clientScripts))
    viewFiles[url] ??= file

  const databaseOptions = typeof config.agent.database === 'object' ? config.agent.database : undefined
  const revisionProbe = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: root, stdout: 'pipe', stderr: 'ignore' })
  const sourceRevision = revisionProbe.exitCode === 0 ? revisionProbe.stdout.toString().trim() : undefined

  return {
    config,
    agentEntry,
    prepareEntry,
    appFiles,
    migrationFiles,
    configFiles,
    viewFiles,
    migrationRunner: fileURLToPath(import.meta.resolve('@stacksjs/database/compiled-migrations')),
    databaseFilename: databaseOptions?.filename,
    databaseAuth: databaseOptions?.auth,
    sourceRevision,
  }
}
