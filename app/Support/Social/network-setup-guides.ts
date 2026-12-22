import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const guideSlugs = {
  bluesky: 'bluesky',
  mastodon: 'mastodon',
  twitter: 'x',
  linkedin: 'linkedin',
  instagram: 'instagram',
  threads: 'threads',
  reddit: 'reddit',
  opentimes: 'opentimes',
}

export async function loadNetworkSetupGuides(locale = 'en') {
  const language = locale === 'es' ? 'es' : 'en'
  const directory = language === 'es' ? 'docs/es/networks' : 'docs/networks'
  return Object.fromEntries(await Promise.all(Object.entries(guideSlugs).map(async ([provider, slug]) => {
    const path = `${directory}/${slug}.md`
    const markdown = await readFile(join(import.meta.dir, '../../..', path), 'utf8')
    let label: string | undefined
    let steps: string[] | undefined
    const items: string[] = []
    Bun.markdown.render(markdown, {
      heading(text, { level }) {
        if (level === 1) label ??= text
        return text
      },
      listItem(text, { ordered, depth }) {
        if (ordered && depth === 0 && !steps) items.push(text.replace(/\s+/g, ' ').trim())
        return text
      },
      list(text, { ordered, depth }) {
        if (ordered && depth === 0) steps ??= items
        return text
      },
      paragraph: text => `${text} `,
      html: () => null,
    })
    if (!label || !steps?.length) throw new Error(`The ${slug} setup guide requires a title and numbered setup steps`)
    return [provider, {
      label,
      steps,
      language,
      url: `https://github.com/stacksjs/postline/blob/main/${path}`,
    }]
  })))
}
