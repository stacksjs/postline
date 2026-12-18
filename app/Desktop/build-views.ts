/**
 * Build the pages the desktop app carries.
 *
 * `buddy build:desktop` runs this in place of its own view build, and reads
 * the result from `DESKTOP_VIEWS_OUT`. Use the production renderer so the
 * bundled pages carry their layout head, including the CSRF fetch bootstrap.
 */
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { generateStaticSite } from '@stacksjs/stx/ssg'
import { optimizeBuiltCssDirectory } from '../../scripts/lib/optimize-css-icons'
import { workspaceLocale } from '../Support/Localization/workspace'
import { marketingPaths } from '../Support/Marketing/site'
import { WORKSPACE_LANGUAGE_ASSET } from './workspace-language'

const outDir = process.env.DESKTOP_VIEWS_OUT
if (!outDir)
  throw new Error('DESKTOP_VIEWS_OUT is not set: this script is run by `buddy build:desktop`.')

const build = await generateStaticSite({
  domain: 'http://127.0.0.1',
  pagesDir: 'resources/views',
  outputDir: outDir,
  publicDir: 'resources/views/public',
  sitemap: false,
  robots: false,
  generate404: false,
  cache: false,
})
if (build.failedCount) throw new Error(`Could not build ${build.failedCount} desktop view(s).`)

// The production renderer preserves route directories. Remove the public
// site by route so its Analytics article cannot replace the workspace page.
const marketing = new Set(marketingPaths())
for (const page of build.pages) {
  if (marketing.has(page.route)) rmSync(page.outputPath)
}

optimizeBuiltCssDirectory(outDir)

// Prune unreferenced marketing fragments, stylesheets, and raw TypeScript files
// so the compiled desktop executable only embeds assets reachable from workspace views.
function walkFiles(directory: string): string[] {
  const results: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) results.push(...walkFiles(full))
    else results.push(full)
  }
  return results
}

const allFiles = new Set(walkFiles(outDir))
const keptHtml = [...allFiles].filter(file => file.endsWith('.html'))
const reachable = new Set<string>(keptHtml)
const queue = [...keptHtml]
const scanned = new Set<string>()
const assetReference = /(?:\/_stx(?:-fragments)?\/[^\s"'<>\\)]+|\/assets\/[^\s"'<>\\)]+)/g

while (queue.length > 0) {
  const current = queue.pop()!
  if (scanned.has(current)) continue
  scanned.add(current)
  if (!/\.(?:html|js|css|json)$/.test(current)) continue
  const contents = readFileSync(current, 'utf8')
  for (const match of contents.matchAll(assetReference)) {
    const clean = match[0].replace(/[;,)}\]]+$/, '')
    // Client scripts referenced as `.ts` are bundled separately by `appClientScripts`.
    if (clean.endsWith('.ts')) continue
    const candidate = join(outDir, clean)
    if (allFiles.has(candidate) && !reachable.has(candidate)) {
      reachable.add(candidate)
      queue.push(candidate)
    }
  }
}

for (const file of allFiles) {
  if (!reachable.has(file)) rmSync(file, { force: true })
}

await Bun.write(join(outDir, WORKSPACE_LANGUAGE_ASSET), workspaceLocale)
