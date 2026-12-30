import type { PublishContent } from '../../app/Support/Social/types'
import { describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { db } from '@stacksjs/database'
import { featureTest } from '@stacksjs/testing'
import { blog } from '../../app/Services/Social/BlogService'
import { postQueue } from '../../app/Services/Social/QueueService'
import { workspaceArchive } from '../../app/Services/WorkspaceArchiveService'
import { workspaceBlogErrors, workspaceLocale } from '../../app/Support/Localization/workspace'
import { readBlogAttachments } from '../../app/Support/Social/blog-attachments'
import { blogArticle, plainMarkdownTitle } from '../../app/Support/Social/blog-article'
import { renderSafeMarkdown } from '@stacksjs/cms/markdown'
import { excerptFromBlogMarkdown, expandBlogTypography, plainTextFromBlogMarkdown } from '../../app/Support/Social/blog-markdown'
import { composerPreviewCards } from '../../resources/assets/scripts/composer-previews'
import { referencedMediaFiles } from '../../app/Support/Social/stored-content'
import { buildMediaUrl, MEDIA_DIR } from '../../app/Support/Social/uploads'
import { restorePublishedBlog } from '../../app/Support/Social/blog-files'
import { publicBlogPost, publicBlogPosts } from '../../app/Support/Social/public-blog'
import { renderDesktopBlogResponse } from '../../app/Support/Social/public-blog-page'

const database = db as any
const dir = (): string => process.env.POSTLINE_BLOG_DIR!

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD1sAAAAASUVORK5CYII=', 'base64')

async function publish(text: string, title?: string, media?: PublishContent['media']) {
  const uuid = crypto.randomUUID()
  await database.insertInto('posts').values({ uuid, title: 'blog', body: text, status: 'draft', source: 'composer', timezone: 'UTC' }).execute()
  const postId = Number((await database.selectFrom('posts').select(['id']).where('uuid', '=', uuid).executeTakeFirstOrThrow()).id)
  const result = await blog.publishToPost({ id: postId, body: text }, { title, media })
  expect(result.ok).toBe(true)
  const slug = String(result.url).replace('/blog/', '')
  const row = await database.selectFrom('blog_posts').selectAll().where('slug', '=', slug).executeTakeFirstOrThrow()
  return { slug, id: Number(row.id), file: join(dir(), `${slug}.md`), attachments: readBlogAttachments(row.attachments) }
}

describe('the blog', () => {
  test('a script tag in a post body is written as text', async () => {
    const { file } = await publish('Hello <script>alert(1)</script> and [x](javascript:alert(2))', 'Safe post')
    const written = readFileSync(file, 'utf8')
    expect(written).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(written).not.toContain('<script>')
    expect(written).toContain('[x](#)')
  })

  test('a file already on disk is never overwritten by a new post', async () => {
    mkdirSync(dir(), { recursive: true })
    writeFileSync(join(dir(), 'hand-written.md'), 'mine')
    const { slug } = await publish('Body', 'Hand written')
    expect(slug).toBe('hand-written-2')
    expect(readFileSync(join(dir(), 'hand-written.md'), 'utf8')).toBe('mine')
  })

  test('edit, take down, put back and delete', async () => {
    const { id, file, slug } = await publish('First text', 'Lifecycle')

    const edited = await blog.update(id, { title: 'Lifecycle, edited', body: 'Second <b>text</b>' })
    expect(edited.url).toBe(`/blog/${slug}`)
    expect(readFileSync(file, 'utf8')).toContain('Second &lt;b&gt;text&lt;/b&gt;')
    expect(readFileSync(file, 'utf8')).toContain('title: "Lifecycle, edited"')

    const down = await blog.unpublish(id)
    expect(down.status).toBe('draft')
    expect(down.url).toBeNull()
    expect(existsSync(file)).toBe(false)
    expect((await blog.list(500)).find(post => post.id === id)?.status).toBe('draft')

    const back = await blog.republish(id)
    expect(back.url).toBe(`/blog/${slug}`)
    expect(readFileSync(file, 'utf8')).toContain('Second &lt;b&gt;text&lt;/b&gt;')

    await blog.remove(id)
    expect(existsSync(file)).toBe(false)
    expect((await blog.list(500)).some(post => post.id === id)).toBe(false)
    await expect(blog.unpublish(id)).rejects.toThrow(workspaceBlogErrors.notFound)
  })

  test('an unreadable saved image list leaves the Blog post and its published file in place', async () => {
    const { id, file } = await publish('Keep this article public.', 'Unreadable saved images')
    await database.updateTable('blog_posts').set({ attachments: '[' }).where('id', '=', id).execute()
    const message = workspaceLocale === 'es'
      ? 'No se pudieron leer las imágenes guardadas de esta entrada del blog.'
      : 'The saved images for this Blog post could not be read.'

    try {
      await expect(blog.remove(id)).rejects.toThrow(message)
      expect((await blog.list(500)).some(post => post.id === id)).toBe(true)
      expect(readFileSync(file, 'utf8')).toContain('Keep this article public.')
    }
    finally {
      await database.updateTable('blog_posts').set({ attachments: null }).where('id', '=', id).execute()
    }
  })

  test('publishes images in order and serves them only while the article is public', async () => {
    const { id, slug, attachments } = await publish('The article', 'Images', [
      { bytes: png, altText: 'First photo' },
      { bytes: png, altText: 'A second photo' },
    ])
    const names = attachments.map(attachment => attachment.file)
    expect(attachments.map(attachment => attachment.alt)).toEqual(['First photo', 'A second photo'])
    const html = (await publicBlogPost(slug))!.html
    expect(html).toContain('alt="First photo"')
    expect(html).toContain('alt="A second photo"')
    expect(html.indexOf(names[0]!)).toBeLessThan(html.indexOf(names[1]!))
    const blogImage = `/api/postline/blog/media?slug=${slug}&file=${names[0]}`
    ;(await featureTest().get(blogImage)).assertStatus(200)
    const providerUrl = new URL(buildMediaUrl('https://posts.example.com', names[0]!, process.env.APP_KEY)!)
    ;(await featureTest().get(`${providerUrl.pathname}${providerUrl.search}`)).assertStatus(404)

    await blog.update(id, { title: 'Updated images', body: 'Replacement article text' })
    expect((await publicBlogPost(slug))?.html).toContain('alt="First photo"')
    await blog.unpublish(id)
    ;(await featureTest().get(blogImage)).assertStatus(404)
    await blog.republish(id)
    ;(await featureTest().get(blogImage)).assertStatus(200)
    await blog.remove(id)
    expect(names.every(file => !existsSync(join(MEDIA_DIR, file)))).toBe(true)
  })

  test('a failed Blog image replacement explains the problem without changing the published article', async () => {
    const { slug, id, file, attachments } = await publish('Original article text', 'Image replacement fixture', [
      { bytes: png, altText: 'Original image' },
    ])
    const original = readFileSync(file, 'utf8')
    const publishedAt = new Date().toISOString()
    const replacement = { slug, title: 'Replacement title', body: 'Replacement text', publishedAt }
    const spanish = workspaceLocale === 'es'
    try {
      await expect(blog.importPost({
        ...replacement,
        images: [{ bytes: png }, { bytes: Buffer.from('invalid image') }],
      })).rejects.toThrow(spanish
        ? 'No se pudo adjuntar la imagen 2 al blog. Revisa la imagen o su dirección.'
        : 'Image 2 could not be attached to the Blog. Check the image or its address.')
      await expect(blog.importPost({
        ...replacement,
        images: Array.from({ length: 5 }, () => ({ bytes: png })),
      })).rejects.toThrow(spanish
        ? 'Un artículo puede tener hasta 4 imágenes.'
        : 'An article can have at most 4 images.')
      expect(readFileSync(file, 'utf8')).toBe(original)
      expect((await publicBlogPost(slug))?.html).toContain('Original article text')
      const image = await featureTest().get(`/api/postline/blog/media?slug=${slug}&file=${attachments[0]!.file}`)
      image.assertStatus(200)
    }
    finally {
      await blog.remove(id)
    }
  })

  test('a scheduled article keeps its own copy after the queue clears its image', async () => {
    const scheduledAt = new Date(Date.now() + 60_000).toISOString().slice(0, 19).replace('T', ' ')
    const { postId } = await postQueue.save({
      title: 'Scheduled Blog media', text: 'An article with a picture', providers: ['blog'], scheduledAt,
      images: [{ bytes: png, mimeType: 'image/png', altText: 'A scheduled image' }],
    })
    const queued = await database.selectFrom('posts').select('content').where('id', '=', postId).executeTakeFirstOrThrow()
    const queuedFile = referencedMediaFiles(queued.content)[0]!
    const past = new Date(Date.now() - 1000).toISOString().slice(0, 19).replace('T', ' ')
    await database.updateTable('posts').set({ scheduled_at: past }).where('id', '=', postId).execute()
    await postQueue.publishDue()

    const published = await database.selectFrom('blog_posts').selectAll().where('post_id', '=', postId).executeTakeFirstOrThrow()
    const attachment = readBlogAttachments(published.attachments)[0]!
    expect(existsSync(join(MEDIA_DIR, queuedFile))).toBe(false)
    expect(attachment.file).not.toBe(queuedFile)
    expect(readFileSync(join(MEDIA_DIR, attachment.file))).toEqual(png)
    expect((await publicBlogPost(published.slug))?.html).toContain('alt="A scheduled image"')
  })

  test('workspace archives keep Blog images and paid access', async () => {
    const { id, slug } = await publish('Subscriber text', 'Subscriber image', [{ bytes: png, altText: 'Subscriber photo' }])
    await database.updateTable('blog_posts').set({ access: 'paid' }).where('id', '=', id).execute()
    const archive = await workspaceArchive.export()
    const entry = archive.blogPosts.find(post => post.slug === slug)!
    expect(entry.attachments).toEqual([{ data: png.toString('base64'), alt: 'Subscriber photo' }])
    await blog.remove(id)
    await workspaceArchive.import({ ...archive, posts: [], targets: [], campaigns: [], campaignPosts: [], monitors: [], media: {}, blogPosts: [entry] })

    const imported = await database.selectFrom('blog_posts').selectAll().where('slug', '=', slug).executeTakeFirstOrThrow()
    expect(imported.access).toBe('paid')
    expect(await publicBlogPost(slug)).toBeNull()
    const attachment = readBlogAttachments(imported.attachments)[0]!
    expect(readFileSync(join(MEDIA_DIR, attachment.file))).toEqual(png)
    ;(await featureTest().get(`/api/postline/blog/media?slug=${slug}&file=${attachment.file}`)).assertStatus(404)
  })

  test('an edit needs a title and some text', async () => {
    const { id } = await publish('Text', 'Needs both')
    await expect(blog.update(id, { title: ' ', body: 'x' })).rejects.toThrow(workspaceBlogErrors.titleRequired)
    await expect(blog.update(id, { title: 'x', body: '' })).rejects.toThrow(workspaceBlogErrors.bodyRequired)
  })

  test('published Markdown is recoverable with the original heading and URL', async () => {
    const { slug, file } = await publish('東京のお知らせ\n\n**Today’s update**')
    const post = await publicBlogPost(slug)
    expect(post?.url).toBe(`/blog/${encodeURIComponent(slug)}`)
    expect(post?.title).toBe('東京のお知らせ')
    expect(post?.html.trim()).toBe('<p><strong>Today’s update</strong></p>')

    const recovered = join(dir(), 'recovered')
    using snapshot = new Database(process.env.DB_DATABASE_PATH!, { readonly: true })
    await restorePublishedBlog(snapshot, recovered)
    expect(readFileSync(join(recovered, `${slug}.md`), 'utf8')).toBe(readFileSync(file, 'utf8'))
  })

  test('paid and unpublished workspace rows are excluded from the public Blog', async () => {
    const paid = await publish('Reserved text', 'Paid article')
    await database.updateTable('blog_posts').set({ access: 'paid' }).where('id', '=', paid.id).execute()
    const draft = await publish('Draft text', 'Draft article')
    await blog.unpublish(draft.id)

    expect(await publicBlogPost(paid.slug)).toBeNull()
    expect(await publicBlogPost(draft.slug)).toBeNull()
    const urls = (await publicBlogPosts()).map(post => post.url)
    expect(urls).not.toContain(`/blog/${paid.slug}`)
    expect(urls).not.toContain(`/blog/${draft.slug}`)
    const recovered = join(dir(), 'excluded')
    using snapshot = new Database(process.env.DB_DATABASE_PATH!, { readonly: true })
    await restorePublishedBlog(snapshot, recovered)
    expect(existsSync(join(recovered, `${paid.slug}.md`))).toBe(false)
    expect(existsSync(join(recovered, `${draft.slug}.md`))).toBe(false)
  })

  test('backups predating the dedicated published body still recover published files', async () => {
    const recovered = join(dir(), 'legacy')
    using snapshot = new Database(':memory:')
    snapshot.run('CREATE TABLE blog_posts (slug TEXT, title TEXT, body TEXT, status TEXT, published_at TEXT, created_at TEXT)')
    snapshot.run('INSERT INTO blog_posts VALUES (?, ?, ?, ?, ?, ?)', ['old-url', 'Old title', 'Old text', 'published', null, '2025-04-02 10:00:00'])
    await restorePublishedBlog(snapshot, recovered)
    expect(readFileSync(join(recovered, 'old-url.md'), 'utf8')).toContain('date: 2025-04-02\nauthor: Postline\n---\n\nOld text')
  })

  test('fallback titles strip Markdown syntax and live preview never duplicates an untitled body', () => {
    expect(plainMarkdownTitle('**dasdsadada**')).toBe('dasdsadada')
    expect(plainMarkdownTitle('## Launch [Postline](https://postline.sh) `1.0`')).toBe('Launch Postline 1.0')
    expect(blogArticle('**dasdsadada**')).toEqual({ title: 'dasdsadada', body: '**dasdsadada**' })

    const target = {
      key: 'blog',
      provider: 'blog',
      handle: 'Postline Blog',
      account: null,
      connected: true,
      authStatus: 'connected' as const,
      canPublish: true,
      characterLimit: 10000,
      configured: true,
      multi: false,
    }
    const html = new Map([['**dasdsadada**', '<p><strong>dasdsadada</strong></p>']])
    const untitled = composerPreviewCards({
      networks: [target],
      segments: [{ id: 1, text: '**dasdsadada**', preview: null }],
      variants: {},
      images: [],
      title: '',
      spoiler: '',
      blogHtml: html,
    })
    expect(untitled[0]?.posts[0]?.title).toBe('')
    expect(untitled[0]?.posts[0]?.html).toBe('<p><strong>dasdsadada</strong></p>')

    const titled = composerPreviewCards({
      networks: [target],
      segments: [{ id: 1, text: '**dasdsadada**', preview: null }],
      variants: {},
      images: [],
      title: 'Release notes',
      spoiler: '',
      blogHtml: html,
    })
    expect(titled[0]?.posts[0]?.title).toBe('Release notes')
    expect(titled[0]?.posts[0]?.html).toBe('<p><strong>dasdsadada</strong></p>')

    const blueskyTarget = { ...target, key: 'bluesky:1', provider: 'bluesky' as const, characterLimit: 300 }
    const sizedHtml = new Map([['{size:30}dsadasdsadada{/size}', '<p><span class="text-3xl">dsadasdsadada</span></p>']])
    const crossposted = composerPreviewCards({
      networks: [target, blueskyTarget],
      segments: [{ id: 1, text: '{size:30}dsadasdsadada{/size}', preview: null }],
      variants: {},
      images: [],
      title: 'Sized lead',
      spoiler: '',
      blogHtml: sizedHtml,
    })
    expect(crossposted[0]?.posts[0]?.count).toBe('13 / 10000')
    expect(crossposted[0]?.posts[0]?.html).toBe('<p><span class="text-3xl">dsadasdsadada</span></p>')
    expect(crossposted[1]?.posts[0]?.text).toBe('dsadasdsadada')
    expect(crossposted[1]?.posts[0]?.count).toBe('13 / 300')

    const fallback = composerPreviewCards({
      networks: [],
      segments: [{ id: 1, text: '**Editorial** story body', preview: null }],
      variants: {},
      images: [],
      title: 'Medium style story',
      spoiler: '',
      blogHtml: new Map([['**Editorial** story body', '<p><strong>Editorial</strong> story body</p>']]),
      authorName: 'Workspace owner',
      articleLabel: 'Article',
    })
    expect(fallback).toHaveLength(1)
    expect(fallback[0]?.layout).toBe('editorial')
    expect(fallback[0]?.fallbackEditorial).toBe(true)
    expect(fallback[0]?.hasLimit).toBe(false)
    expect(fallback[0]?.name).toBe('Article')
    expect(fallback[0]?.displayName).toBe('Workspace owner')
    expect(fallback[0]?.readMinutes).toBe(1)

    const mastodonTarget = { ...target, key: 'mastodon:1', provider: 'mastodon' as const, handle: '@glenn@mastodon.social', characterLimit: 500 }
    const xTarget = { ...target, key: 'twitter:2', provider: 'twitter' as const, handle: 'glenn', displayName: 'Glenn', characterLimit: 280 }
    const social = composerPreviewCards({
      networks: [mastodonTarget, xTarget],
      segments: [{ id: 1, text: 'Shipping live previews', preview: null }],
      variants: {},
      images: [],
      title: '',
      spoiler: 'Preview note',
      blogHtml: new Map(),
    })
    expect(social[0]?.layout).toBe('mastodon')
    expect(social[0]?.avatarTone).toContain('rounded-xl')
    expect(social[0]?.handle).toBe('@glenn@mastodon.social')
    expect(social[0]?.posts[0]?.spoiler).toBe('Preview note')
    expect(social[1]?.layout).toBe('twitter')
    expect(social[1]?.displayName).toBe('Glenn')
    expect(social[1]?.handle).toBe('@glenn')
  })

  test('renders Blog font-size spans in articles while leaving code literals and fallback titles clean', async () => {
    expect(plainMarkdownTitle('{size:24}**Big announcement**{/size}')).toBe('Big announcement')
    expect(plainTextFromBlogMarkdown('{size:30}**sdsdasdasdadads**{/size}')).toBe('sdsdasdasdadads')
    expect(plainTextFromBlogMarkdown('## Heading\n\n*Note* on [Postline](https://postline.sh)')).toBe('Heading\n\nNote on Postline (https://postline.sh)')
    expect(excerptFromBlogMarkdown('## Heading\n\n{size:24}**Large lead**{/size} with [link](https://postline.sh)')).toBe('Heading Large lead with link')
    const { slug, id } = await publish('{size:24}**Large lead**{/size}\n\n{size:14}Fine print{/size} and `{size:24}literal{/size}`', 'Sized post')
    try {
      const listed = (await blog.list(500)).find(post => post.id === id)
      expect(listed?.excerpt).toBe('Large lead Fine print and literal')
      const html = (await publicBlogPost(slug))!.html
      expect(html).toContain('<span class="text-2xl"><strong>Large lead</strong></span>')
      expect(html).toContain('<span class="text-sm">Fine print</span>')
      expect(html).toContain('<code>{size:24}literal{/size}</code>')
    }
    finally {
      await blog.remove(id)
    }
  })

  test('renders standalone desktop Blog index and article pages while rejecting hidden or invalid slugs', async () => {
    const { slug, id } = await publish('{font:serif}{size:24}**Matcha boom**{/size}{/font}\n\n{font:mono}Ceremonial{/font} and `{font:serif}literal{/font}`.', 'Matcha Craze')
    try {
      expect(plainMarkdownTitle('{font:serif}{size:24}**Matcha boom**{/size}{/font}')).toBe('Matcha boom')
      expect(plainTextFromBlogMarkdown('{font:serif}Charter text{/font}')).toBe('Charter text')
      expect(excerptFromBlogMarkdown('{font:serif}Charter text{/font} and {font:mono}mono{/font}')).toBe('Charter text and mono')

      const index = await renderDesktopBlogResponse('/blog')
      expect(index.status).toBe(200)
      expect(index.headers.get('cache-control')).toBe('no-store')
      expect(index.headers.get('content-security-policy')).toContain('default-src \'none\'')
      const indexHtml = await index.text()
      expect(indexHtml).toContain('Matcha Craze')
      expect(indexHtml).toContain(`/blog/${slug}`)
      expect(indexHtml).not.toContain('{font:')

      const article = await renderDesktopBlogResponse(`/blog/${slug}`)
      expect(article.status).toBe(200)
      const articleHtml = await article.text()
      expect(articleHtml).toContain('<h1 class="article-title">Matcha Craze</h1>')
      expect(articleHtml).toContain("font-family: 'Geist'")
      expect(articleHtml).toContain('.prose { font-family: var(--font-sans);')
      expect(articleHtml).toContain('.font-blog-serif { font-family: Charter')
      expect(articleHtml).toContain('<span class="font-blog-serif"><span class="text-2xl"><strong>Matcha boom</strong></span></span>')
      expect(articleHtml).toContain('<span class="font-blog-mono">Ceremonial</span>')
      expect(articleHtml).toContain('<code>{font:serif}literal{/font}</code>')

      const head = await renderDesktopBlogResponse(`/blog/${slug}`, true)
      expect(head.status).toBe(200)
      expect(await head.text()).toBe('')

      for (const badPath of ['/blog/does-not-exist', '/blog/..', '/blog/a/b', '/blog/%E0%A4%A']) {
        const missing = await renderDesktopBlogResponse(badPath)
        expect(missing.status).toBe(404)
      }

      await blog.unpublish(id)
      expect((await renderDesktopBlogResponse(`/blog/${slug}`)).status).toBe(404)
      expect(await (await renderDesktopBlogResponse('/blog')).text()).not.toContain(`/blog/${slug}`)
    }
    finally {
      await blog.remove(id)
    }
  })

  test('typography markers inside HTML attributes never break out of quoted attributes', () => {
    const imgHtml = expandBlogTypography(renderSafeMarkdown('![{size:24}x{/size} onerror=alert(1)](https://example.com/a.png)'))
    expect(imgHtml).toContain('alt="{size:24}x{/size} onerror=alert(1)"')
    expect(imgHtml).not.toContain('<span')

    const linkHtml = expandBlogTypography(renderSafeMarkdown('[click](https://example.com "{font:serif}x{/font} onmouseover=alert(1)")'))
    expect(linkHtml).toContain('title="{font:serif}x{/font} onmouseover=alert(1)"')
    expect(linkHtml).not.toContain('<span')

    const nested = expandBlogTypography(renderSafeMarkdown('{size:24}![{size:30}nested{/size}](https://example.com/a.png) **bold**{/size}'))
    expect(nested).toContain('<span class="text-2xl"><img src="https://example.com/a.png" alt="{size:30}nested{/size}" /> <strong>bold</strong></span>')

    const closingInAlt = expandBlogTypography(renderSafeMarkdown('{size:24}![{/size}](https://example.com/a.png) after{/size}'))
    expect(closingInAlt).toContain('<span class="text-2xl"><img src="https://example.com/a.png" alt="{/size}" /> after</span>')
  })

  test('writePublishedBlogFile rejects malformed frontmatter dates (#237)', async () => {
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { writePublishedBlogFile } = await import('../../app/Support/Social/blog-files')
    const dir = mkdtempSync(join(tmpdir(), 'postline-blog-date-'))
    try {
      await writePublishedBlogFile('date-injection', 'Safe Title', '2026\nlayout: evil', 'Body text', dir)
      const content = readFileSync(join(dir, 'date-injection.md'), 'utf8')
      expect(content).not.toContain('layout: evil')
      expect(content).toMatch(/^---\ntitle: "Safe Title"\ndate: \d{4}-\d{2}-\d{2}\nauthor: Postline\n---/)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('publicBlogPost and blog preview neutralize protocol-relative // links and unsafe Markdown (#237)', async () => {
    mkdirSync(dir(), { recursive: true })
    const slug = 'protocol-relative-disk-check'
    const filePath = join(dir(), `${slug}.md`)
    writeFileSync(filePath, [
      '---',
      'title: "Disk Security Check"',
      'date: 2026-12-30',
      '---',
      '',
      'See [phish](//evil.example/login) and [safe](https://postline.sh).',
    ].join('\n'))

    try {
      const post = await publicBlogPost(slug)
      expect(post).not.toBeNull()
      expect(post!.html).not.toContain('//evil.example')
      expect(post!.html).toContain('href="https://postline.sh"')
      expect(post!.html).toContain('href="#"')
    }
    finally {
      const { unlinkSync } = await import('node:fs')
      if (existsSync(filePath)) unlinkSync(filePath)
    }

    const { renderSafeBlogMarkdown } = await import('../../app/Support/Social/safe-markdown')
    const previewHtml = expandBlogTypography(renderSafeBlogMarkdown('[x](//evil.example) [y][1]\n\n[1]: //evil.example/ref', { headingIds: false }))
    expect(previewHtml).not.toContain('//evil.example')
  })
})
