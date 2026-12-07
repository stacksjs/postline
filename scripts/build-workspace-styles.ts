import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'

const [, , locale, output] = process.argv
if (locale !== 'en' && locale !== 'es')
  throw new Error('Usage: bun scripts/build-workspace-styles.ts <en|es> [output-directory]')

// Match the production server's minified ts-css output so reuseServeCssGroup()
// can split every served document against the prebuilt workspace stylesheet plan.
process.env.NODE_ENV = 'production'
process.env.APP_ENV = 'production'
process.env.POSTLINE_WORKSPACE_LOCALE = locale
const [{ loadServeCssGroups }, { generateStaticSite }, { workspaceNavigation }] = await Promise.all([
  import('@stacksjs/stx'),
  import('@stacksjs/stx/ssg'),
  import('../app/Support/Localization/workspace'),
])
const artifact = resolve(output ?? 'storage/framework/dist-workspace-css', `${locale}.json`)
await mkdir(dirname(artifact), { recursive: true })
const stage = await mkdtemp(join(dirname(artifact), '.build-'))

try {
  const planPath = join(stage, 'workspace.json')
  const result = await generateStaticSite({
    domain: 'http://127.0.0.1',
    pagesDir: 'resources/views',
    outputDir: join(stage, 'views'),
    publicDir: 'resources/views/public',
    sitemap: false,
    robots: false,
    generate404: false,
    cache: false,
    serveCssGroups: planPath,
  })
  if (result.failedCount) throw new Error(`Could not build ${result.failedCount} workspace view(s).`)

  const routes = [...new Set(['/setup', ...workspaceNavigation.map(link => new URL(link.href, 'http://localhost').pathname)])]
  const pages = new Map(result.pages.map(page => [page.route, page.outputPath]))
  for (const route of routes) {
    const path = pages.get(route)
    if (!path || !(await Bun.file(path).text()).includes('name="stx-css-group" content="postline-workspace"'))
      throw new Error(`Missing ${route} from the ${locale} workspace stylesheet group.`)
  }
  const group = (await loadServeCssGroups(planPath)).get('postline-workspace')
  if (!group?.base || group.pages.length < routes.length)
    throw new Error(`The ${locale} workspace stylesheet group is incomplete.`)

  await rename(planPath, artifact)
  console.log(`Built ${locale} workspace styles for ${routes.length} routes.`)
}
finally {
  await rm(stage, { recursive: true, force: true })
}
