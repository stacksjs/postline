import type { BlogAttachment } from '../../Support/Social/blog-attachments'
import type { CrosspostTargetResult, PublishContent } from '../../Support/Social/types'
import type { ActiveOpenTimesCredentials, OpenTimesConnectionStatus } from './OpenTimesService'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { db } from '@stacksjs/database'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceBlogErrors, workspaceText } from '../../Support/Localization/workspace'
import { blogArticle } from '../../Support/Social/blog-article'
import { blogBodyWithAttachments, readBlogAttachments, removeBlogAttachments, saveBlogAttachments } from '../../Support/Social/blog-attachments'
import { blogFile, writePublishedBlogFile } from '../../Support/Social/blog-files'
import { excerptFromBlogMarkdown } from '../../Support/Social/blog-markdown'
import { classifyFailure } from '../../Support/Social/retry'
import { MEDIA_DIR, mediaContentType } from '../../Support/Social/uploads'
import { OpenTimesApiError } from './Drivers/OpenTimesDriver'
import { openTimes } from './OpenTimesService'
import { ensureAccount, now, uuid } from './support'

const database = db as any

/** Postline's own blog has no external character ceiling worth enforcing. */
const BLOG_CHARACTER_LIMIT = 10000

export interface BlogPostView {
  id: number
  title: string
  slug: string
  excerpt: string | null
  body: string
  status: 'published' | 'draft'
  publishedAt: string | null
  /** Where it can be read, while it is published (prefers live Open Times URL when synced). */
  url: string | null
  /** Local Postline blog path while published. */
  localUrl: string | null
  remoteProvider: string | null
  remotePostId: string | null
  remoteUrl: string | null
  remoteSyncedAt: string | null
}

/**
 * A URL slug from a title, in any script. Latin accents drop to their base
 * letter (café, cafe); other scripts keep their letters, so a Japanese or
 * Greek title is not emptied to "post" (#117). Marks inside a script (kana
 * voicing, Devanagari vowel signs) are kept and recomposed.
 */
export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036F]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, '')
    .normalize('NFC')
    .trim()
    .replace(/[\s-]+/g, '-')
    .slice(0, 80)
    .replace(/^-+|-+$/g, '') || 'post'
}

/**
 * A slug no post uses, in the database or on disk. Checking the database
 * alone let a new post overwrite a Markdown file put there some other way.
 */
async function uniqueSlug(base: string): Promise<string> {
  let candidate = base
  for (let attempt = 2; attempt < 50; attempt++) {
    const existing = await database
      .selectFrom('blog_posts')
      .select(['id'])
      .where('slug', '=', candidate)
      .executeTakeFirst()
    if (!existing && !existsSync(blogFile(candidate))) return candidate
    candidate = `${base}-${attempt}`
  }
  return `${base}-${uuid().slice(0, 8)}`
}

/**
 * Upload each locally saved blog attachment to The Open Times and rewrite local
 * `/api/postline/blog/media?...` links in the Markdown body to their public
 * remote URLs so images render on the published Open Times article.
 */
async function buildRemoteBlogMarkdown(
  markdownBody: string,
  slug: string,
  attachments: readonly BlogAttachment[],
  creds: ActiveOpenTimesCredentials,
): Promise<{ body: string, firstImageUrl: string | null }> {
  if (!attachments.length) return { body: markdownBody, firstImageUrl: null }

  let rewritten = markdownBody
  let firstImageUrl: string | null = null

  for (const attachment of attachments) {
    const file = Bun.file(join(MEDIA_DIR, attachment.file))
    if (!(await file.exists())) continue
    const bytes = new Uint8Array(await file.arrayBuffer())
    const mimeType = mediaContentType(attachment.file)
    const uploaded = await openTimes.driver.uploadMedia(creds, {
      bytes,
      mimeType,
      filename: attachment.file,
      altText: attachment.alt || undefined,
    })
    const remoteRef = uploaded.path || uploaded.url
    if (!firstImageUrl) firstImageUrl = remoteRef
    const localUrl = `/api/postline/blog/media?slug=${encodeURIComponent(slug)}&file=${encodeURIComponent(attachment.file)}`
    rewritten = rewritten.replaceAll(localUrl, remoteRef)
  }

  return { body: rewritten, firstImageUrl }
}

async function handleOpenTimesError(creds: ActiveOpenTimesCredentials, error: unknown): Promise<never> {
  if (error instanceof OpenTimesApiError && error.status === 401)
    await openTimes.markExpired(creds.connectionId)
  throw error
}

/**
 * The blog is "just another crosspost target": publishing writes a
 * `blog_posts` row locally and — when an Open Times publication is connected —
 * publishes directly to The Open Times `/api/v1/posts`, syncing edits,
 * unpublish, republish, and deletes.
 */
export class BlogService {
  async status(): Promise<{
    provider: 'blog'
    handle: string
    canPublish: boolean
    characterLimit: number
    configured: boolean
    openTimes: OpenTimesConnectionStatus
  }> {
    const ot = await openTimes.status()
    return {
      provider: 'blog',
      handle: ot.connected && ot.publicationName ? ot.publicationName : 'Postline Blog',
      canPublish: true,
      characterLimit: BLOG_CHARACTER_LIMIT,
      configured: true,
      openTimes: ot,
    }
  }

  async publishToPost(
    post: { id: number, body: string },
    content?: PublishContent,
  ): Promise<CrosspostTargetResult> {
    const targetUuid = uuid()
    const createdAt = now()

    await database.insertInto('post_targets').values({
      uuid: targetUuid,
      provider: 'blog',
      status: 'publishing',
      post_id: post.id,
      created_at: createdAt,
      updated_at: createdAt,
    }).execute()

    const target = await database
      .selectFrom('post_targets')
      .selectAll()
      .where('uuid', '=', targetUuid)
      .executeTakeFirstOrThrow()

    let attachments: BlogAttachment[] = []
    let markdownPath: string | null = null
    try {
      // Explicit title (long-form composer) keeps the whole text as body;
      // otherwise the first line doubles as the title and is stripped.
      const { title, body: articleText } = blogArticle(post.body, content?.title)
      const body = post.body.trim()
      const slug = await uniqueSlug(slugify(title))
      const accountId = await ensureAccount()
      const publishedAt = now()
      const excerpt = excerptFromBlogMarkdown(articleText)

      attachments = await saveBlogAttachments(content?.media || [])
      const markdownBody = blogBodyWithAttachments(articleText, slug, attachments)
      await writePublishedBlogFile(slug, title, publishedAt, markdownBody, undefined, 'wx')
      markdownPath = blogFile(slug)

      const localUrl = `/blog/${slug}`
      let remoteProvider: string | null = null
      let remoteConnectionId: number | null = null
      let remotePostId: string | null = null
      let remoteUrl: string | null = null
      let remoteSyncedAt: string | null = null

      const creds = await openTimes.activeCredentials()
      if (creds) {
        try {
          const remoteMedia = await buildRemoteBlogMarkdown(markdownBody, slug, attachments, creds)
          const blogOpts = content?.options?.blog
          const idempotencyKey = `postline-blog-${post.id}-${Bun.hash(`${title}\n${articleText}`).toString(36)}`
          const remote = await openTimes.driver.createPost(creds, {
            title,
            body: remoteMedia.body,
            excerpt: excerpt || null,
            slug,
            status: 'published',
            access: blogOpts?.access === 'paid' ? 'paid' : 'free',
            tags: blogOpts?.tags,
            imageUrl: remoteMedia.firstImageUrl,
            sendNewsletter: blogOpts?.sendNewsletter === true,
            externalSourceId: String(post.id),
          }, { idempotencyKey })

          remoteProvider = 'opentimes'
          remoteConnectionId = creds.connectionId
          remotePostId = String(remote.id)
          remoteUrl = remote.url || `${creds.siteUrl}${remote.path}`
          remoteSyncedAt = publishedAt
        }
        catch (error) {
          await handleOpenTimesError(creds, error)
        }
      }

      const finalUrl = remoteUrl || localUrl
      await database.transaction((tx: typeof database) => {
        tx.insertInto('blog_posts').values({
          uuid: uuid(),
          title,
          slug,
          body,
          published_body: markdownBody,
          attachments: attachments.length ? JSON.stringify(attachments) : null,
          excerpt,
          status: 'published',
          published_at: publishedAt,
          remote_provider: remoteProvider,
          remote_connection_id: remoteConnectionId,
          remote_post_id: remotePostId,
          remote_url: remoteUrl,
          remote_synced_at: remoteSyncedAt,
          post_id: post.id,
          account_id: accountId,
          created_at: publishedAt,
          updated_at: publishedAt,
        }).execute()

        tx.updateTable('post_targets').set({
          status: 'published',
          published_at: publishedAt,
          remote_uri: finalUrl,
          failure_reason: null,
          updated_at: publishedAt,
        }).where('id', '=', target.id).execute()
      })

      return { provider: 'blog', ok: true, url: finalUrl, uri: finalUrl, targetId: Number(target.id) }
    }
    catch (error) {
      if (markdownPath) await rm(markdownPath, { force: true }).catch(() => {})
      await removeBlogAttachments(attachments).catch(() => {})
      const message = error instanceof Error ? error.message : String(error)
      await database.updateTable('post_targets').set({
        status: 'failed',
        failure_reason: message.slice(0, 1000),
        updated_at: now(),
      }).where('id', '=', target.id).execute()

      return { provider: 'blog', ok: false, error: message, targetId: Number(target.id), retry: classifyFailure(error) }
    }
  }

  /**
   * Publish an existing local-only Blog post to the connected Open Times
   * publication, uploading any saved attachments along the way.
   */
  async syncToOpenTimes(id: number): Promise<BlogPostView> {
    const row = await this.find(id)
    const creds = await openTimes.activeCredentials()
    if (!creds)
      throw new UserFacingError('Connect an Open Times publication in Settings → Channels before syncing.')

    const slug = String(row.slug)
    const title = String(row.title)
    const status = String(row.status) === 'published' ? 'published' : 'draft'
    const attachments = readBlogAttachments(row.attachments)
    const markdownBody = String(row.published_body ?? blogBodyWithAttachments(String(row.body), slug, attachments))
    const excerpt = excerptFromBlogMarkdown(String(row.excerpt || row.body || '')) || null
    const syncedAt = now()

    try {
      const remoteMedia = await buildRemoteBlogMarkdown(markdownBody, slug, attachments, creds)
      const remote = row.remote_provider === 'opentimes' && row.remote_post_id
        ? await openTimes.driver.updatePost(creds, row.remote_post_id, {
            title,
            body: remoteMedia.body,
            excerpt,
            status,
            imageUrl: remoteMedia.firstImageUrl,
          })
        : await openTimes.driver.createPost(creds, {
            title,
            body: remoteMedia.body,
            excerpt,
            slug,
            status,
            access: row.access === 'paid' ? 'paid' : 'free',
            imageUrl: remoteMedia.firstImageUrl,
            sendNewsletter: false,
            externalSourceId: String(row.id),
          }, { idempotencyKey: `postline-blog-sync-${row.id}` })

      const remoteUrl = remote.url || (status === 'published' ? `${creds.siteUrl}${remote.path}` : null)
      await database.updateTable('blog_posts').set({
        remote_provider: 'opentimes',
        remote_connection_id: creds.connectionId,
        remote_post_id: String(remote.id),
        remote_url: remoteUrl,
        remote_synced_at: syncedAt,
        updated_at: syncedAt,
      }).where('id', '=', row.id).execute()

      return toView({
        ...row,
        remote_provider: 'opentimes',
        remote_connection_id: creds.connectionId,
        remote_post_id: String(remote.id),
        remote_url: remoteUrl,
        remote_synced_at: syncedAt,
      })
    }
    catch (error) {
      if (error instanceof OpenTimesApiError && error.status === 401)
        await openTimes.markExpired(creds.connectionId)
      throw new UserFacingError(error instanceof Error ? error.message : String(error))
    }
  }

  /**
   * Bring one post over from another platform (ImportService). Keyed on the
   * slug: a post already there under it is updated, so running an import
   * twice does not duplicate it. A new one is published with its file, so it
   * appears on the blog like any other.
   */
  async importPost(input: {
    title: string
    body: string
    slug?: string
    publishedAt: string
    status?: 'published' | 'draft'
    access?: 'free' | 'paid'
    images?: PublishContent['media']
  }, options: { dryRun?: boolean, createdThisRun?: Set<string> } = {}): Promise<'created' | 'updated'> {
    const title = input.title.trim().slice(0, 200)
    const body = input.body.trim()
    const wanted = input.slug?.trim() ? slugify(input.slug) : slugify(title)
    const existing = await database.selectFrom('blog_posts').selectAll().where('slug', '=', wanted).executeTakeFirst()
    const madeThisRun = options.createdThisRun?.has(wanted) ?? false
    const same = existing && !madeThisRun && (input.slug?.trim() || String(existing.title) === title)

    if (options.dryRun) {
      if (!same) options.createdThisRun?.add(wanted)
      return same ? 'updated' : 'created'
    }

    const slug = same ? String(existing.slug) : await uniqueSlug(wanted)
    const status = input.status ?? (same && existing.status === 'draft' ? 'draft' : 'published')
    const access = input.access ?? (same && existing.access === 'paid' ? 'paid' : 'free')
    const publicArticle = status === 'published' && access === 'free'
    const wasPublic = same && existing.status === 'published' && existing.access === 'free'
    options.createdThisRun?.add(wanted)
    options.createdThisRun?.add(slug)
    const previous = same ? readBlogAttachments(existing.attachments) : []
    const attachments = input.images === undefined ? previous : await saveBlogAttachments(input.images)
    const markdownBody = blogBodyWithAttachments(body, slug, attachments)
    const updatedAt = now()
    const values = {
      title,
      body,
      published_body: markdownBody,
      attachments: attachments.length ? JSON.stringify(attachments) : null,
      excerpt: excerptFromBlogMarkdown(body),
      status,
      access,
      published_at: input.publishedAt,
      updated_at: updatedAt,
    }

    let changedFile = false
    try {
      if (same) {
        if (publicArticle) {
          const flag = wasPublic ? 'w' : 'wx'
          await writePublishedBlogFile(slug, title, input.publishedAt, markdownBody, undefined, flag)
          changedFile = true
        }
        else if (wasPublic) {
          await rm(blogFile(slug), { force: true })
          changedFile = true
        }
        await database.updateTable('blog_posts').set(values).where('id', '=', existing.id).execute()
      }
      else {
        if (publicArticle) {
          await writePublishedBlogFile(slug, title, input.publishedAt, markdownBody, undefined, 'wx')
          changedFile = true
        }
        await database.insertInto('blog_posts').values({
          ...values,
          uuid: uuid(),
          slug,
          account_id: await ensureAccount(),
          created_at: updatedAt,
        }).execute()
      }
    }
    catch (error) {
      if (changedFile) {
        if (wasPublic) {
          await writePublishedBlogFile(slug, String(existing.title), String(existing.published_at || existing.created_at),
            String(existing.published_body ?? existing.body)).catch(() => {})
        }
        else await rm(blogFile(slug), { force: true }).catch(() => {})
      }
      if (input.images !== undefined) await removeBlogAttachments(attachments).catch(() => {})
      throw error
    }
    if (input.images !== undefined) await removeBlogAttachments(previous)
    if (same) return 'updated'
    return 'created'
  }

  /** Blog posts, newest first: published ones, and ones taken down. */
  async list(limit = 50): Promise<BlogPostView[]> {
    const rows = await database
      .selectFrom('blog_posts')
      .selectAll()
      .where('status', 'in', ['published', 'draft'])
      .orderBy('id', 'desc')
      .limit(limit)
      .execute()
    return rows.map(toView)
  }

  /**
   * Change a post's title or text. A published post's page changes with it;
   * its address does not, so links to it keep working.
   */
  async update(id: number, input: { title: string, body: string }): Promise<BlogPostView> {
    const row = await this.find(id)
    const title = input.title.trim().slice(0, 200)
    const body = input.body.trim()
    if (!title) throw new UserFacingError(workspaceBlogErrors.titleRequired)
    if (!body) throw new UserFacingError(workspaceBlogErrors.bodyRequired)

    const updatedAt = now()
    const slug = String(row.slug)
    const attachments = readBlogAttachments(row.attachments)
    const markdownBody = blogBodyWithAttachments(body, slug, attachments)
    const excerpt = excerptFromBlogMarkdown(body)

    let remoteUrl = row.remote_url ? String(row.remote_url) : null
    let remoteSyncedAt = row.remote_synced_at ? String(row.remote_synced_at) : null
    if (row.remote_provider === 'opentimes' && row.remote_post_id) {
      const creds = await this.remoteCredentialsForMutation()
      if (creds) {
        try {
          const remoteMedia = await buildRemoteBlogMarkdown(markdownBody, slug, attachments, creds)
          const updated = await openTimes.driver.updatePost(creds, row.remote_post_id, {
            title,
            body: remoteMedia.body,
            excerpt,
            imageUrl: remoteMedia.firstImageUrl,
          })
          remoteUrl = updated.url || remoteUrl
          remoteSyncedAt = updatedAt
        }
        catch (error) {
          try {
            await handleOpenTimesError(creds, error)
          }
          catch (handled) {
            throw new UserFacingError(handled instanceof Error ? handled.message : String(handled))
          }
        }
      }
    }

    if (row.status === 'published' && row.access === 'free') await writePublishedBlogFile(slug, title, String(row.published_at || updatedAt), markdownBody)
    await database.updateTable('blog_posts')
      .set({
        title,
        body,
        published_body: markdownBody,
        excerpt,
        remote_url: remoteUrl,
        remote_synced_at: remoteSyncedAt,
        updated_at: updatedAt,
      })
      .where('id', '=', row.id)
      .execute()
    return toView({ ...row, title, body, excerpt, remote_url: remoteUrl, remote_synced_at: remoteSyncedAt })
  }

  /** Take a post off the site. It stays here, and can be published again. */
  async unpublish(id: number): Promise<BlogPostView> {
    const row = await this.find(id)
    const stamp = now()
    let remoteSyncedAt = row.remote_synced_at ? String(row.remote_synced_at) : null

    if (row.remote_provider === 'opentimes' && row.remote_post_id) {
      const creds = await this.remoteCredentialsForMutation()
      if (creds) {
        try {
          await openTimes.driver.updatePost(creds, row.remote_post_id, { status: 'draft' })
          remoteSyncedAt = stamp
        }
        catch (error) {
          try {
            await handleOpenTimesError(creds, error)
          }
          catch (handled) {
            throw new UserFacingError(handled instanceof Error ? handled.message : String(handled))
          }
        }
      }
    }

    await rm(blogFile(String(row.slug)), { force: true })
    await database.updateTable('blog_posts').set({
      status: 'draft',
      remote_synced_at: remoteSyncedAt,
      updated_at: stamp,
    }).where('id', '=', row.id).execute()
    return toView({ ...row, status: 'draft', remote_synced_at: remoteSyncedAt })
  }

  /** Put a taken-down post back on the site, at the address it had. */
  async republish(id: number): Promise<BlogPostView> {
    const row = await this.find(id)
    if (row.access === 'free' && row.status !== 'published' && existsSync(blogFile(String(row.slug))))
      throw new UserFacingError(workspaceText('workspace.blogErrors.slugConflict', { slug: String(row.slug) }))

    const publishedAt = row.published_at || now()
    const stamp = now()
    let remoteUrl = row.remote_url ? String(row.remote_url) : null
    let remoteSyncedAt = row.remote_synced_at ? String(row.remote_synced_at) : null

    if (row.remote_provider === 'opentimes' && row.remote_post_id) {
      const creds = await this.remoteCredentialsForMutation()
      if (creds) {
        try {
          const updated = await openTimes.driver.updatePost(creds, row.remote_post_id, { status: 'published' })
          remoteUrl = updated.url || `${creds.siteUrl}${updated.path}`
          remoteSyncedAt = stamp
        }
        catch (error) {
          try {
            await handleOpenTimesError(creds, error)
          }
          catch (handled) {
            throw new UserFacingError(handled instanceof Error ? handled.message : String(handled))
          }
        }
      }
    }

    if (row.access === 'free') await writePublishedBlogFile(String(row.slug), String(row.title), String(publishedAt), String(row.published_body ?? row.body))
    await database.updateTable('blog_posts').set({
      status: 'published',
      published_at: publishedAt,
      remote_url: remoteUrl,
      remote_synced_at: remoteSyncedAt,
      updated_at: stamp,
    }).where('id', '=', row.id).execute()
    return toView({ ...row, status: 'published', published_at: publishedAt, remote_url: remoteUrl, remote_synced_at: remoteSyncedAt })
  }

  /** Delete a post for good: its page, remote copy (if connected), and record. */
  async remove(id: number): Promise<void> {
    const row = await this.find(id)
    const attachments = readBlogAttachments(row.attachments)

    if (row.remote_provider === 'opentimes' && row.remote_post_id) {
      const creds = await openTimes.activeCredentials()
      if (creds) {
        try {
          await openTimes.driver.deletePost(creds, row.remote_post_id)
        }
        catch (error) {
          // A 404 means it was already deleted on The Open Times; proceed with local delete.
          if (!(error instanceof OpenTimesApiError && error.status === 404)) {
            try {
              await handleOpenTimesError(creds, error)
            }
            catch (handled) {
              throw new UserFacingError(handled instanceof Error ? handled.message : String(handled))
            }
          }
        }
      }
    }

    await rm(blogFile(String(row.slug)), { force: true })
    await database.deleteFrom('blog_posts').where('id', '=', row.id).execute()
    await removeBlogAttachments(attachments)
  }

  private async remoteCredentialsForMutation(): Promise<ActiveOpenTimesCredentials | null> {
    const creds = await openTimes.activeCredentials()
    if (creds) return creds
    const st = await openTimes.status()
    if (st.authStatus === 'expired')
      throw new UserFacingError('Your Open Times API token expired. Reconnect in Settings → Channels to sync changes.')
    return null
  }

  private async find(id: number): Promise<any> {
    const row = await database.selectFrom('blog_posts').selectAll().where('id', '=', id).executeTakeFirst()
    if (!row || !['published', 'draft'].includes(String(row.status))) throw new UserFacingError(workspaceBlogErrors.notFound)
    return row
  }
}

function toView(row: any): BlogPostView {
  const published = String(row.status) === 'published'
  const localUrl = published ? `/blog/${row.slug}` : null
  const remoteUrl = row.remote_url ? String(row.remote_url) : null
  return {
    id: Number(row.id),
    title: String(row.title),
    slug: String(row.slug),
    excerpt: excerptFromBlogMarkdown(String(row.excerpt || row.body || '')) || null,
    body: String(row.body),
    status: published ? 'published' : 'draft',
    publishedAt: row.published_at || null,
    url: published ? (remoteUrl || localUrl) : null,
    localUrl,
    remoteProvider: row.remote_provider ? String(row.remote_provider) : null,
    remotePostId: row.remote_post_id ? String(row.remote_post_id) : null,
    remoteUrl,
    remoteSyncedAt: row.remote_synced_at ? String(row.remote_synced_at) : null,
  }
}

export const blog = new BlogService()
