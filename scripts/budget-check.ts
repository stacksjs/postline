/**
 * Hold the built site to its weight budgets (#188).
 *
 *   bun scripts/budget-check.ts [dist] [--locale en|es]
 *
 * Run after `bun run build:frontend`. It measures the gzip size of the
 * page's inline scripts, including inert island setup, and its initial
 * local script assets, including the deferred STX runtime and router (#186).
 * It also counts linked and inline stylesheets and
 * preloaded fonts, the initial HTML (#187), and the new CSS on workspace
 * navigations (#185).
 * The CI site job uses it to enforce budgets and flag
 * scripts, stylesheets, fonts, and images loaded from another origin.
 * With --locale, every measured page must declare the expected language.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { decodeHTMLAttribute } from 'entities'

const { values: { locale }, positionals: [directory = 'dist'] } = parseArgs({
  allowPositionals: true,
  options: { locale: { type: 'string' } },
})
const dist = resolve(import.meta.dir, '..', directory)
const KB = 1024
export const BUDGETS = { script: 150 * KB, stx: 60 * KB, css: 30 * KB, fonts: 60 * KB, navigationCss: 5 * KB, html: 30_000 }
const REMOTE_ASSET = /^(?:https?:)?\/\//i
const ASSET_BASE = new URL('https://postline-build.invalid')
const ASSET_LINK_RELS = new Set(['stylesheet', 'preload', 'modulepreload', 'icon'])
const SCRIPT_TYPES = new Set(['module', 'text/javascript', 'application/javascript', 'stx/island'])

/** The workspace pages, which carry the app's scripts. */
const WORKSPACE_PAGES = ['composer', 'queue', 'timeline', 'analytics', 'campaigns', 'listening', 'inbox', 'activity', 'writing', 'settings']
const APP_PAGES = [...WORKSPACE_PAGES, 'login', 'setup']
const DOCUMENT_NAVIGATION_PAGES = new Set(['login', 'setup', 'settings'])

const gz = (text: string | Uint8Array): number => gzipSync(typeof text === 'string' ? Buffer.from(text) : text).length
function local(path: string): string | null {
  if (REMOTE_ASSET.test(path)) return null
  const file = join(dist, path.split(/[?#]/)[0]!)
  return existsSync(file) ? file : null
}

// A srcset URL can contain commas, including in a data URL. Only trailing
// commas on the URL token and commas between candidates are separators.
function* imageCandidateUrls(srcset: string): Generator<string> {
  const urlToken = /[\t\n\f\r ,]*([^,\t\n\f\r ][^\t\n\f\r ]*)/y
  const descriptors = /(?:[^,(]|\([^)]*(?:\)|$))*(?:,|$)/y
  let offset = 0
  while (offset < srcset.length) {
    urlToken.lastIndex = offset
    const match = urlToken.exec(srcset)
    if (!match) return
    const url = match[1]!
    yield url.replace(/,+$/, '')
    offset = urlToken.lastIndex
    if (!url.endsWith(',')) {
      descriptors.lastIndex = offset
      if (!descriptors.test(srcset)) return
      offset = descriptors.lastIndex
    }
  }
}

const failures: string[] = []
const rows: string[] = []
const cssByPage = new Map<string, { inline: number, linked: Map<string, number> }>()
const cssWeights = new Map<string, number>()
for (const page of APP_PAGES) {
  const file = join(dist, `${page}.html`)
  if (!existsSync(file)) {
    failures.push(`${page}: not built`)
    continue
  }
  const html = readFileSync(file, 'utf8')
  const htmlBytes = Buffer.byteLength(html)
  if (htmlBytes >= BUDGETS.html)
    failures.push(`${page}: HTML is ${htmlBytes} bytes, must be smaller than 30,000 bytes`)
  const stxScripts = new Set<string>()
  const remoteHosts = new Set<string>()
  function checkAssetUrl(value: string): void {
    if (!value) return
    const url = URL.parse(value, ASSET_BASE)
    if (url && (url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== ASSET_BASE.origin)
      remoteHosts.add(url.host)
  }

  function checkImageCandidates(value: string | null): void {
    if (!value) return
    for (const url of imageCandidateUrls(decodeHTMLAttribute(value))) checkAssetUrl(url)
  }

  new HTMLRewriter().on('script[data-stx-runtime], script[data-stx-router]', {
    element(element) {
      const part = element.hasAttribute('data-stx-router') ? 'router' : 'runtime'
      if (part === 'router' && DOCUMENT_NAVIGATION_PAGES.has(page))
        failures.push(`${page}: document navigation should not load the workspace router`)
      const src = element.getAttribute('src')
      if (!src) {
        failures.push(`${page}: STX ${part} must load from a built script`)
        return
      }
      const module = element.getAttribute('type')?.trim().toLowerCase() === 'module'
      if (element.hasAttribute('async') || (!module && !element.hasAttribute('defer')))
        failures.push(`${page}: STX ${part} must be deferred`)
      stxScripts.add(src)
    },
  }).on('script[src], img[src], source[src], iframe[src]', {
    element(element) {
      checkAssetUrl(decodeHTMLAttribute(element.getAttribute('src') ?? ''))
    },
  }).on('img[srcset], source[srcset]', {
    element(element) {
      checkImageCandidates(element.getAttribute('srcset'))
    },
  }).on('link[rel]', {
    element(element) {
      const rels = (element.getAttribute('rel') ?? '').toLowerCase().split(/[\t\n\f\r ]+/)
      if (rels.some(rel => ASSET_LINK_RELS.has(rel)))
        checkAssetUrl(decodeHTMLAttribute(element.getAttribute('href') ?? ''))
      if (rels.includes('preload') && element.getAttribute('as')?.toLowerCase() === 'image')
        checkImageCandidates(element.getAttribute('imagesrcset'))
    },
  }).transform(html)
  for (const host of remoteHosts) failures.push(`${page}: loads from another origin (${host})`)
  if (locale !== undefined) {
    const language = html.match(/<html\b[^>]*\s+lang\s*=\s*["']([^"']+)["']/i)?.[1]
    if (language !== locale) failures.push(`${page}: expected document language ${locale}, found ${language ?? 'none'}`)
  }

  let script = 0
  let stx = 0
  const inlineScripts: string[] = []
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = match[1]!
    const type = attrs.match(/(?:^|\s)type\s*=\s*["']([^"']*)["']/i)?.[1]?.trim().toLowerCase()
    if (type && !SCRIPT_TYPES.has(type)) continue
    const src = attrs.match(/(?:^|\s)src\s*=\s*["']([^"']+)["']/i)?.[1]
    if (src) {
      const path = local(src)
      if (path) {
        const bytes = gz(readFileSync(path))
        script += bytes
        if (stxScripts.has(src)) stx += bytes
      }
      else if (!REMOTE_ASSET.test(src)) failures.push(`${page}: script missing from the build (${src})`)
    }
    else if (match[2]!.trim()) inlineScripts.push(match[2]!)
  }
  // Inline blocks share the HTML response's compression dictionary. Linked
  // assets are separate responses, each with a dictionary of its own.
  if (inlineScripts.length) script += gz(inlineScripts.join('\n'))

  const inlineStyles = Array.from(html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi), match => match[1])
  const inline = inlineStyles.length ? gz(inlineStyles.join('\n')) : 0
  const linked = new Map<string, number>()
  let css = inline
  for (const match of html.matchAll(/<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*>/gi)) {
    const href = match[0].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]
    const path = href ? local(href) : null
    if (!href || !path) {
      failures.push(`${page}: stylesheet missing from the build (${href ?? 'no URL'})`)
      continue
    }
    let weight = cssWeights.get(path)
    if (weight === undefined) {
      weight = gz(readFileSync(path))
      cssWeights.set(path, weight)
    }
    linked.set(href, weight)
    css += weight
  }
  cssByPage.set(page, { inline, linked })

  // The fonts a page waits for: the ones it preloads. Others named in its CSS
  // load only when text set in them is drawn.
  let fonts = 0
  for (const match of html.matchAll(/<link\b(?=[^>]*rel\s*=\s*["']preload["'])(?=[^>]*as\s*=\s*["']font["'])[^>]*>/gi)) {
    const href = match[0].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]
    const path = href ? local(href) : null
    if (path) fonts += readFileSync(path).length
  }

  rows.push(`${page.padEnd(10)} script ${(script / KB).toFixed(1).padStart(6)} KB   STX ${(stx / KB).toFixed(1).padStart(5)} KB   css ${(css / KB).toFixed(1).padStart(5)} KB   fonts ${(fonts / KB).toFixed(1).padStart(5)} KB   HTML ${String(htmlBytes).padStart(6)} B`)
  const limit = BUDGETS
  if (script > limit.script) failures.push(`${page}: scripts ${(script / KB).toFixed(1)} KB gzipped, budget ${limit.script / KB} KB`)
  if (stx >= limit.stx) failures.push(`${page}: STX runtime and router ${(stx / KB).toFixed(1)} KB gzipped, must be under ${limit.stx / KB} KB`)
  if (css > limit.css) failures.push(`${page}: CSS ${(css / KB).toFixed(1)} KB gzipped, budget ${limit.css / KB} KB`)
  if (fonts > limit.fonts) failures.push(`${page}: fonts ${(fonts / KB).toFixed(1)} KB, budget ${limit.fonts / KB} KB`)
}

let largest = { from: '', to: '', bytes: 0 }
for (const from of WORKSPACE_PAGES) {
  const previous = cssByPage.get(from)
  if (!previous) continue
  for (const to of WORKSPACE_PAGES) {
    const next = cssByPage.get(to)
    if (from === to || !next) continue
    // A full document can reuse linked assets but must carry its inline CSS again.
    let bytes = next.inline
    for (const [href, weight] of next.linked) {
      if (!previous.linked.has(href)) bytes += weight
    }
    if (bytes > largest.bytes) largest = { from, to, bytes }
    if (bytes >= BUDGETS.navigationCss)
      failures.push(`${from} → ${to}: ${(bytes / KB).toFixed(2)} KiB of new CSS, must be under ${BUDGETS.navigationCss / KB} KiB`)
  }
}

console.log(rows.join('\n'))
if (largest.bytes)
  console.log(`Largest workspace navigation CSS transfer: ${(largest.bytes / KB).toFixed(2)} KiB (${largest.from} → ${largest.to})`)
if (failures.length) {
  console.error(`\n${failures.length} failed checks:\n${failures.map(line => `  ${line}`).join('\n')}`)
  process.exit(1)
}
console.log('\nEvery app page is within its budgets.')
