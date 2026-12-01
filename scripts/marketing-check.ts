import { join } from 'node:path'
import { desktopRelease } from '../app/Support/Marketing/desktop-release'
import { marketingPaths } from '../app/Support/Marketing/site'
import { url, urlTo } from '../config/domains'

const root = join(import.meta.dir, '..')
const dist = join(root, 'dist')
const paths = marketingPaths(join(root, 'resources/views'))
const expected = [...paths, '/blog'].map(urlTo).sort()
const sitemap = await Bun.file(join(dist, 'sitemap.xml')).text()
const listed = Array.from(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g), match => match[1]).sort()
if (JSON.stringify(listed) !== JSON.stringify(expected))
  throw new Error(`Sitemap must list exactly the public pages on ${url}. Found ${listed.join(', ')}.`)

const robots = await Bun.file(join(dist, 'robots.txt')).text()
if (!robots.split(/\r?\n/).includes(`Sitemap: ${urlTo('/sitemap.xml')}`))
  throw new Error('robots.txt does not point to the canonical sitemap.')

for (const path of paths) {
  const html = await Bun.file(join(dist, path === '/' ? 'index.html' : `${path.slice(1)}.html`)).text()
  const attribute = (selector: string, name: string) => {
    const values: string[] = []
    new HTMLRewriter().on(selector, { element: (element) => { values.push(element.getAttribute(name) ?? '') } }).transform(html)
    if (values.length !== 1 || !values[0]) throw new Error(`${path} needs one ${name} on ${selector}.`)
    return values[0]
  }

  let usesClientNavigation = false
  new HTMLRewriter().on('script[data-stx-router], script[data-stx-runtime], a[data-stx-link]', {
    element() { usesClientNavigation = true },
  }).transform(html)
  if (usesClientNavigation)
    throw new Error(`${path} must use document navigation without the STX runtime or router.`)

  const canonical = attribute('link[rel=canonical]', 'href')
  const shareUrl = attribute('meta[property="og:url"]', 'content')
  const card = attribute('meta[property="og:image"]', 'content')
  const twitterCard = attribute('meta[name="twitter:image"]', 'content')
  if (canonical !== urlTo(path) || shareUrl !== canonical || !card.startsWith(`${url}/images/og/`) || twitterCard !== card)
    throw new Error(`${path} has inconsistent canonical or share URLs.`)

  new HTMLRewriter().on('a[data-no-router], a[aria-current="page"]', {
    element(element) {
      const href = element.getAttribute('href')
      const current = element.getAttribute('aria-current') === 'page'
      if (!href || current !== (href === path))
        throw new Error(`${path} has an invalid current-page link to ${href ?? '(missing href)'}.`)
    },
  }).transform(html)

  if (path === '/') {
    let hasDownloadLink = false
    new HTMLRewriter().on('main a[href="/download"]', {
      element() { hasDownloadLink = true },
    }).transform(html)
    if (!hasDownloadLink) throw new Error('The home page must retain its Download link.')

    let networkRows = 0
    let hiddenNetworkRows = 0
    new HTMLRewriter().on('[data-network-marquee] li', {
      element(element) {
        networkRows++
        if (element.hasAttribute('aria-hidden')) hiddenNetworkRows++
      },
    }).transform(html)
    if (networkRows !== 6 || hiddenNetworkRows)
      throw new Error('The initial homepage must include each supported network once.')

    const screenshotPreloads = new Map<string, { type: string | null, srcset: string | null, sizes: string | null }>()
    new HTMLRewriter().on('head link[rel=preload][as=image]', {
      element(element) {
        const media = element.getAttribute('media') || ''
        if (screenshotPreloads.has(media) || element.getAttribute('fetchpriority') !== 'high' || element.hasAttribute('href'))
          throw new Error('Each Composer image preload must be responsive and target one desktop color scheme.')
        screenshotPreloads.set(media, { type: element.getAttribute('type'), srcset: element.getAttribute('imagesrcset'), sizes: element.getAttribute('imagesizes') })
      },
    }).transform(html)
    if (screenshotPreloads.size !== 2) throw new Error('The homepage needs light and dark desktop Composer image preloads.')

    for (const view of ['composer', 'queue']) {
      const picture = `picture[data-product-screenshot="${view}"]`
      const photo = `${picture} img`
      const alt = attribute(photo, 'alt')
      const fallback = attribute(photo, 'src')
      const sizes = attribute(photo, 'sizes')
      const light = attribute(photo, 'srcset')
      const sources: Array<{ media: string | null, type: string | null, srcset: string, sizes: string | null }> = []
      new HTMLRewriter().on(`${picture} source`, {
        element(element) {
          sources.push({
            media: element.getAttribute('media'),
            type: element.getAttribute('type'),
            srcset: element.getAttribute('srcset') || '',
            sizes: element.getAttribute('sizes'),
          })
        },
      }).on(photo, {
        element(element) {
          const lazy = element.getAttribute('loading') === 'lazy'
          if (element.getAttribute('fetchpriority') === 'high' || lazy !== (view === 'queue'))
            throw new Error(`The ${view} screenshot needs its viewport-specific loading policy.`)
        },
      }).transform(html)

      const dark = sources.filter(source => source.media === '(prefers-color-scheme: dark)')
      if (!alt.includes('Postline') || !dark.length || dark.some((source, index) => sources[index] !== source))
        throw new Error(`The ${view} screenshot needs descriptive text and dark sources before the light sources.`)
      if (sources.some(source => source.sizes !== sizes))
        throw new Error(`Every ${view} source must describe the same display widths.`)
      if (view === 'composer') {
        for (const scheme of ['light', 'dark']) {
          const source = sources.find(source => source.media === (scheme === 'light' ? null : '(prefers-color-scheme: dark)'))
          const preload = screenshotPreloads.get(`(min-width: 640px) and (prefers-color-scheme: ${scheme})`)
          if (!source?.type || !preload || preload.type !== source.type || preload.srcset !== source.srcset || preload.sizes !== sizes)
            throw new Error(`The ${scheme} desktop preload must match the Composer picture source.`)
        }
      }

      const assets = new Set([fallback])
      for (const srcset of [light, ...sources.map(source => source.srcset)]) {
        const candidates = srcset.split(',').map(candidate => candidate.trim().match(/^(\/[^\s]+) (\d+)w$/))
        const widths = candidates.flatMap(candidate => candidate ? [Number(candidate[2])] : [])
        if (widths.length !== candidates.length || new Set(widths).size < 2)
          throw new Error(`The ${view} screenshot needs responsive image variants for each source.`)
        for (const candidate of candidates) assets.add(candidate![1]!)
      }
      for (const image of assets) {
        const file = Bun.file(join(dist, image))
        if (!image.startsWith('/_stx/images/') || !await file.exists() || file.size === 0)
          throw new Error(`Missing built product screenshot ${image}.`)
      }
    }
    const json = html.match(/<script\b[^>]*type="application\/ld\+json"[^>]*>([^<]*)<\/script>/)?.[1]
    const graph: Record<string, unknown>[] = json ? JSON.parse(json)['@graph'] : []
    if (!Array.isArray(graph)) throw new Error('The home page is missing its structured data graph.')
    const application = graph.find(entry => entry['@type'] === 'SoftwareApplication')
    if (!application || application.url !== canonical
      || !graph.some(entry => entry['@type'] === 'FAQPage' && Array.isArray(entry.mainEntity) && entry.mainEntity.length))
      throw new Error('The home page is missing application or FAQ structured data.')
    if (application.operatingSystem !== desktopRelease.operatingSystem || application.processorRequirements !== 'Apple silicon (ARM64)')
      throw new Error('The software listing must describe the Apple silicon macOS desktop release.')
  }
  if (path === '/download') {
    if (attribute('a[data-download-dmg]', 'href') !== desktopRelease.download
      || !html.includes(`Needs ${desktopRelease.operatingSystem} on Apple silicon`)
      || !html.includes('docker compose -f cloud/compose.yml up --build --detach')
      || html.includes('data-legacy-installer') !== desktopRelease.legacyInstaller)
      throw new Error('The download page must identify the Mac build and describe browser access.')
  }
}
