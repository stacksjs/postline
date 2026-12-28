import type { WebviewAgentModule } from '@stacksjs/desktop-build'
import type { Schedule } from './schedule'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import process from 'node:process'
import { channelsPath } from '../Support/settings-paths'
import { startWorkspaceScanner, stopWorkspaceScanner } from './malware-scanner'
import { finishWorkspacePreparation } from './Prepare'

let schedule: Schedule | undefined
let backgroundBoot: Promise<void> | undefined
let stopping = false
let cachedWebRoot: string | null = null
let webScriptFiles: Map<string, string> | null = null

function resolveDesktopScriptFile(pathname: string): string | null {
  const webRoot = process.env.POSTLINE_WEB_ROOT
  if (!webRoot || !pathname.startsWith('/assets/scripts/')) return null
  const normalizedRoot = resolve(webRoot)
  if (!webScriptFiles || cachedWebRoot !== normalizedRoot) {
    const manifestPath = join(normalizedRoot, 'web-manifest.json')
    if (!existsSync(manifestPath)) return null
    try {
      const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
      const files = new Map<string, string>()
      const rootPrefix = normalizedRoot.endsWith(sep) ? normalizedRoot : `${normalizedRoot}${sep}`
      for (const [urlPath, relPath] of Object.entries(raw)) {
        if (!urlPath.startsWith('/assets/scripts/') || typeof relPath !== 'string' || !relPath || relPath.includes('\0'))
          continue
        const candidate = resolve(normalizedRoot, ...relPath.split('/'))
        if (!candidate.startsWith(rootPrefix)) continue
        files.set(urlPath, candidate)
      }
      cachedWebRoot = normalizedRoot
      webScriptFiles = files
    }
    catch {
      return null
    }
  }
  const file = webScriptFiles.get(pathname)
  return file && existsSync(file) ? file : null
}

export default {
  async start() {
    stopping = false
    // Stacks owns auth tables separately from its numbered migrations.
    // The desktop owner does not log in, but network OAuth uses those tables.
    const { migrateAuthTables } = await import('@stacksjs/database/auth-tables')
    const auth = await migrateAuthTables()
    if (!auth.success) throw new Error(auth.error ?? 'Could not initialize the authentication tables.')

    // Stacks prepares the workspace and finishes all database migrations
    // before starting the agent. An older build can still read app.key if
    // the database upgrade fails.
    finishWorkspacePreparation()

    // Start the background scheduler and upload scanner off the window-open
    // critical path so Craft paints the workspace immediately on launch.
    backgroundBoot = (async () => {
      try {
        const [
          { startSchedule }, { readHeartbeats },
          { default: publishScheduledPosts }, { default: deliverPostWebhooks }, { default: syncEngagementMetrics },
          { default: scanKeywordMonitors }, { default: importDraftFeeds }, { default: syncFollowedBlogs },
          { default: syncDirectMessages }, { default: autoDeletePosts },
          { default: keepTokensAlive }, { default: pruneLocalData },
        ] = await Promise.all([
          import('./schedule'),
          import('../Support/heartbeat'),
          import('../Jobs/PublishScheduledPosts.ts'),
          import('../Jobs/DeliverPostWebhooks.ts'),
          import('../Jobs/SyncEngagementMetrics.ts'),
          import('../Jobs/ScanKeywordMonitors.ts'),
          import('../Jobs/ImportDraftFeeds.ts'),
          import('../Jobs/SyncFollowedBlogs.ts'),
          import('../Jobs/SyncDirectMessages.ts'),
          import('../Jobs/AutoDeletePosts.ts'),
          import('../Jobs/KeepTokensAlive.ts'),
          import('../Jobs/PruneLocalData.ts'),
        ])
        if (stopping) return
        schedule = startSchedule({
          publishScheduledPosts, deliverPostWebhooks, syncEngagementMetrics, scanKeywordMonitors, importDraftFeeds, syncFollowedBlogs,
          syncDirectMessages, autoDeletePosts, keepTokensAlive, pruneLocalData,
        }, {
          say: line => console.error(line),
          // Resume overdue jobs when the app opens.
          lastRuns: async () => Object.fromEntries((await readHeartbeats()).map(beat => [beat.job, beat.lastStartedAt])),
        })
        startWorkspaceScanner()
      }
      catch (error) {
        if (!stopping) console.error('[postline] background services failed to start:', error)
      }
    })()
  },

  fetch(request) {
    const { pathname, searchParams } = new URL(request.url)
    if (pathname === '/' || pathname === '/login')
      return Response.redirect(new URL('/composer', request.url).toString(), 302)
    if (pathname === '/accounts' || pathname === '/accounts/')
      return new Response(null, { status: 302, headers: { Location: channelsPath(searchParams), 'Cache-Control': 'no-store' } })
    if ((request.method === 'GET' || request.method === 'HEAD')
      && (pathname === '/blog' || pathname === '/blog/' || pathname.startsWith('/blog/'))) {
      return import('../Support/Social/public-blog-page')
        .then(({ renderDesktopBlogResponse }) => renderDesktopBlogResponse(pathname, request.method === 'HEAD'))
    }
    if (request.method === 'GET' && pathname.startsWith('/assets/scripts/')) {
      const scriptFile = resolveDesktopScriptFile(pathname)
      if (scriptFile) {
        return new Response(Bun.file(scriptFile), {
          headers: {
            'Content-Type': 'text/javascript; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      }
    }
  },

  async beforeInstall() {
    try {
      const database = process.env.DB_DATABASE_PATH
      if (!database) throw new Error('The workspace database path is missing.')
      const { backupBeforeDesktopUpdate } = await import('./update-backup')
      const backup = backupBeforeDesktopUpdate(database)
      console.log(`[postline] saved pre-update workspace database to ${backup}`)
    }
    catch (error) {
      console.error('[postline] pre-update workspace backup failed', error)
      throw new Error('Postline could not back up its workspace database. Check that the workspace is available and has free space, then try again.', { cause: error })
    }
  },

  async stop() {
    stopping = true
    await backgroundBoot
    backgroundBoot = undefined
    schedule?.stop()
    schedule = undefined
    await stopWorkspaceScanner()
  },
} satisfies WebviewAgentModule
