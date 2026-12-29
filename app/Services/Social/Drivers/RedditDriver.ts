import { Buffer } from 'node:buffer'
import process from 'node:process'
import { fetchPublicUrl, OutboundUrlError, outboundUrlProblem } from '@stacksjs/security'
import type { AuthoredPost, AuthoredPostPage, RemotePostRef, SocialIdentityCredentials } from '../../../Support/Social/types'
import { blogArticle } from '../../../Support/Social/blog-article'
import { stripBlogFontMarkers } from '../../../Support/Social/blog-markdown'

export const REDDIT_CHARACTER_LIMIT = 40_000
export const REDDIT_TITLE_LIMIT = 300
export const REDDIT_MAX_IMAGES = 1

const REDDIT_AUTH_URL = 'https://www.reddit.com/api/v1/authorize'
const REDDIT_TOKEN_URL = 'https://www.reddit.com/api/v1/access_token'
const REDDIT_API_ORIGIN = 'https://oauth.reddit.com'
const DEFAULT_TIMEOUT_MS = 20_000
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const DEFAULT_USER_AGENT = 'desktop:org.stacksjs.postline:v0.3.3 (by /u/postline)'

const SUBREDDIT_NAME = /^[A-Za-z0-9][A-Za-z0-9_]{1,20}$/
const PROFILE_TARGET = /^u_[A-Za-z0-9_-]{3,20}$/
const REDDIT_ASSET_ID = /^[A-Za-z0-9_-]{1,128}$/

export class RedditApiError extends Error {
  readonly status: number
  readonly retryAfter?: string | null
  readonly code?: string
  readonly body?: string

  constructor(message: string, status: number, options: { retryAfter?: string | null, code?: string, body?: string } = {}) {
    super(message)
    this.name = 'RedditApiError'
    this.status = status
    this.retryAfter = options.retryAfter
    this.code = options.code
    this.body = options.body
  }
}

export interface RedditTokenResponse {
  accessToken: string
  refreshToken?: string
  expiresIn?: number
  scope?: string
}

export interface RedditAccount {
  id: string
  username: string
  displayName?: string
}

export interface RedditSubredditOption {
  name: string
  title: string
  subscribers?: number
  over18?: boolean
}

export interface RedditFlairOption {
  id: string
  text: string
}

export interface RedditPublishOptions {
  subreddit?: string
  kind?: 'self' | 'link'
  url?: string
  flairId?: string
  flairText?: string
  nsfw?: boolean
  spoiler?: boolean
}

export interface RedditPublishInput {
  text: string
  title?: string
  media?: Array<{
    url?: string
    bytes?: Uint8Array
    mimeType?: string
    altText?: string
  }>
  external?: {
    uri: string
    title?: string
    description?: string
  }
  reddit?: RedditPublishOptions
}

export interface RedditPublishedPost {
  provider: 'reddit'
  uri: string
  cid?: string
  url?: string
}

export interface RedditPostMetrics {
  uri: string
  likes: number
  replies: number
  reposts: number
}

export interface RedditDriverOptions {
  fetcher?: typeof fetch
  timeoutMs?: number
  userAgent?: string
}

/**
 * Normalize a subreddit (`r/typescript` -> `typescript`) or user profile (`u/jane` -> `u_jane`).
 * Rejects path traversal, spaces, or invalid characters before sending to Reddit.
 */
export function normalizeRedditSubreddit(raw: string | null | undefined): string {
  const cleaned = String(raw ?? '').trim().replace(/^\/+/, '')
  if (!cleaned) return ''
  if (/^u\//i.test(cleaned)) {
    const profile = `u_${cleaned.slice(2).trim()}`
    if (!PROFILE_TARGET.test(profile))
      throw new Error('Enter a valid subreddit (for example, r/programming) or Reddit profile (u/username).')
    return profile
  }
  if (/^u_/i.test(cleaned)) {
    if (!PROFILE_TARGET.test(cleaned))
      throw new Error('Enter a valid subreddit (for example, r/programming) or Reddit profile (u/username).')
    return cleaned
  }
  const sub = cleaned.replace(/^r\//i, '').trim()
  if (!SUBREDDIT_NAME.test(sub))
    throw new Error('Enter a valid subreddit name (letters, numbers, and underscores, 2-21 characters).')
  return sub
}

export function redditFullname(idOrFullname: string): string {
  const value = String(idOrFullname || '').trim()
  if (!value) return ''
  if (/^t3_[a-z0-9]+$/i.test(value)) return value
  const fromUrl = value.match(/\/comments\/([a-z0-9]+)(?:\/|$)/i)
  if (fromUrl?.[1]) return `t3_${fromUrl[1]}`
  if (/^[a-z0-9]+$/i.test(value)) return `t3_${value}`
  return value
}

function defaultUserAgent(): string {
  const configured = String(process.env.REDDIT_USER_AGENT || '').trim()
  return configured || DEFAULT_USER_AGENT
}

function extractRedditJsonError(payload: any): { code?: string, message?: string } | null {
  const errors = payload?.json?.errors
  if (Array.isArray(errors) && errors.length > 0 && Array.isArray(errors[0])) {
    const [code, message] = errors[0]
    return {
      code: typeof code === 'string' ? code : undefined,
      message: typeof message === 'string' ? message : (typeof code === 'string' ? code : undefined),
    }
  }
  if (typeof payload?.message === 'string' && payload.message.trim()) {
    return { code: typeof payload?.error === 'string' ? payload.error : undefined, message: payload.message.trim() }
  }
  if (typeof payload?.error_description === 'string' && payload.error_description.trim()) {
    return { code: typeof payload?.error === 'string' ? payload.error : undefined, message: payload.error_description.trim() }
  }
  if (typeof payload?.error === 'string' && payload.error.trim()) {
    return { code: payload.error.trim(), message: payload.error.trim() }
  }
  return null
}

function sanitizeRedditHttpUrl(raw: unknown): string | null {
  const value = String(raw ?? '').trim()
  if (!value || /[\s\0]/.test(value)) return null
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    if (parsed.username || parsed.password) return null
    return value
  }
  catch {
    return null
  }
}

function sanitizeRedditPermalink(raw: unknown): string | null {
  const value = String(raw ?? '').trim()
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\s\0\\]/.test(value)) return null
  return value
}

async function readCappedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader)
    return (await response.text().catch(() => '')).slice(0, maxBytes)

  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (total + value.byteLength > maxBytes) {
        chunks.push(value.subarray(0, maxBytes - total))
        total = maxBytes
        await reader.cancel().catch(() => {})
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
  }
  catch {
    return ''
  }

  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(merged)
}

function humanizeRedditError(code: string | undefined, message: string | undefined, status: number): string {
  const raw = String(message || '').trim()
  const clean = raw && raw.length <= 300 && !/[{}<>]|\n\s+at /.test(raw) ? raw : ''
  switch (code) {
    case 'SUBREDDIT_NOEXIST':
      return 'That subreddit does not exist on Reddit.'
    case 'SUBREDDIT_NOTALLOWED':
      return 'This Reddit account is not allowed to post in that subreddit.'
    case 'FLAIR_REQUIRED':
    case 'SUBMIT_VALIDATION_FLAIR_REQUIRED':
      return 'That subreddit requires a post flair. Choose a flair in Reddit options before publishing.'
    case 'ALREADY_SUB':
      return 'That link has already been submitted to this subreddit.'
    case 'RATELIMIT':
      return clean || 'Reddit rate limited this account. Try again shortly.'
    case 'NO_TEXT':
    case 'NO_URL':
      return clean || 'Reddit rejected the post because required content was missing.'
    case 'BAD_IMAGE':
      return 'Reddit rejected the uploaded image.'
    default:
      break
  }
  if (status === 401)
    return clean || 'Your Reddit sign-in expired or was revoked. Reconnect in Settings -> Channels.'
  if (status === 403)
    return clean || 'Reddit refused this action. Check subreddit rules and account permissions.'
  if (status === 429)
    return clean || 'Reddit rate limit reached. Postline will retry shortly.'
  if (status >= 500)
    return clean || 'Reddit returned a server error. Try again shortly.'
  return clean || `Reddit rejected the request (${status}).`
}

function trimTitle(raw: string): string {
  const normalized = raw.replace(/\s+/g, ' ').trim()
  if (normalized.length <= REDDIT_TITLE_LIMIT) return normalized
  return `${normalized.slice(0, REDDIT_TITLE_LIMIT - 1).trimEnd()}…`
}

function readRetryAfter(headers: Headers): string | null {
  return headers.get('retry-after') || headers.get('x-ratelimit-reset')
}

export class RedditDriver {
  readonly provider = 'reddit' as const
  readonly characterLimit = REDDIT_CHARACTER_LIMIT
  private readonly fetcher: typeof fetch
  private readonly timeoutMs: number
  private readonly userAgent: string

  constructor(options: RedditDriverOptions = {}) {
    this.fetcher = options.fetcher ?? fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.userAgent = options.userAgent?.trim() || defaultUserAgent()
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('Reddit request timed out.')), this.timeoutMs)
    try {
      return await this.fetcher(url, { ...init, redirect: 'error', signal: controller.signal })
    }
    finally {
      clearTimeout(timer)
    }
  }

  private async requestJson<T>(url: string, init: RequestInit): Promise<T> {
    const headers = new Headers(init.headers)
    if (!headers.has('User-Agent')) headers.set('User-Agent', this.userAgent)
    if (!headers.has('Accept')) headers.set('Accept', 'application/json')

    const res = await this.fetchWithTimeout(url, { ...init, headers })
    const rawBody = await readCappedText(res, MAX_RESPONSE_BYTES)
    let payload: any = {}
    if (rawBody) {
      try {
        payload = JSON.parse(rawBody)
      }
      catch {}
    }
    const err = extractRedditJsonError(payload)
    if (!res.ok || (Array.isArray(payload?.json?.errors) && payload.json.errors.length > 0)) {
      const status = !res.ok ? res.status : (err?.code === 'RATELIMIT' ? 429 : 422)
      throw new RedditApiError(
        humanizeRedditError(err?.code, err?.message, status),
        status,
        { retryAfter: readRetryAfter(res.headers), code: err?.code, body: rawBody },
      )
    }
    return payload as T
  }

  getAuthUrl(input: {
    clientId: string
    redirectUrl: string
    scopes: string[]
    state: string
    duration?: 'permanent' | 'temporary'
  }): string {
    const url = new URL(REDDIT_AUTH_URL)
    url.searchParams.set('client_id', input.clientId)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('state', input.state)
    url.searchParams.set('redirect_uri', input.redirectUrl)
    url.searchParams.set('duration', input.duration ?? 'permanent')
    url.searchParams.set('scope', input.scopes.join(' '))
    return url.toString()
  }

  private basicAuthHeader(clientId: string, clientSecret: string): string {
    return `Basic ${Buffer.from(`${clientId}:${clientSecret || ''}`).toString('base64')}`
  }

  async exchangeCode(input: {
    clientId: string
    clientSecret: string
    redirectUrl: string
    code: string
  }): Promise<RedditTokenResponse> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUrl,
    })
    const data = await this.requestJson<{
      access_token?: string
      refresh_token?: string
      expires_in?: number
      scope?: string
    }>(REDDIT_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Authorization': this.basicAuthHeader(input.clientId, input.clientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    })
    if (!data.access_token)
      throw new RedditApiError('Reddit did not return an access token.', 502)
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || undefined,
      expiresIn: typeof data.expires_in === 'number' ? data.expires_in : undefined,
      scope: data.scope,
    }
  }

  async refreshToken(input: {
    clientId: string
    clientSecret: string
    refreshToken: string
  }): Promise<RedditTokenResponse> {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: input.refreshToken,
    })
    const data = await this.requestJson<{
      access_token?: string
      refresh_token?: string
      expires_in?: number
      scope?: string
    }>(REDDIT_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Authorization': this.basicAuthHeader(input.clientId, input.clientSecret),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    })
    if (!data.access_token)
      throw new RedditApiError('Reddit did not return a refreshed access token.', 502)
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || input.refreshToken,
      expiresIn: typeof data.expires_in === 'number' ? data.expires_in : undefined,
      scope: data.scope,
    }
  }

  async resolveAccount(accessToken: string): Promise<RedditAccount> {
    const data = await this.requestJson<{
      id?: string
      name?: string
      subreddit?: { title?: string }
    }>(`${REDDIT_API_ORIGIN}/api/v1/me`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (!data.id || !data.name)
      throw new RedditApiError('Reddit did not return an account profile.', 502)
    return {
      id: data.id,
      username: data.name,
      displayName: data.subreddit?.title?.trim() || data.name,
    }
  }

  async listSubreddits(accessToken: string, limit = 100): Promise<RedditSubredditOption[]> {
    const url = `${REDDIT_API_ORIGIN}/subreddits/mine/subscriber?limit=${Math.min(100, Math.max(1, limit))}&raw_json=1`
    const data = await this.requestJson<{
      data?: { children?: Array<{ data?: { display_name?: string, title?: string, subscribers?: number, over18?: boolean, subreddit_type?: string } }> }
    }>(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    const children = data?.data?.children ?? []
    return children
      .map(child => child.data)
      .filter((item): item is NonNullable<typeof item> => Boolean(item?.display_name) && item?.subreddit_type !== 'user')
      .map(item => ({
        name: String(item.display_name),
        title: String(item.title || item.display_name),
        subscribers: typeof item.subscribers === 'number' ? item.subscribers : undefined,
        over18: Boolean(item.over18),
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async listFlairs(accessToken: string, subreddit: string): Promise<RedditFlairOption[]> {
    const sr = normalizeRedditSubreddit(subreddit)
    if (!sr || sr.startsWith('u_')) return []
    const url = `${REDDIT_API_ORIGIN}/r/${encodeURIComponent(sr)}/api/link_flair_v2?raw_json=1`
    try {
      const data = await this.requestJson<Array<{ id?: string, text?: string }>>(url, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!Array.isArray(data)) return []
      return data
        .filter(item => Boolean(item?.id))
        .map(item => ({ id: String(item.id), text: String(item.text || item.id) }))
    }
    catch (error) {
      if (error instanceof RedditApiError && (error.status === 403 || error.status === 404))
        return []
      throw error
    }
  }

  /**
   * Three-step Reddit native media upload: request S3 upload lease, upload file
   * bytes directly to Reddit's S3 bucket, and return the resulting i.redd.it URL.
   */
  async uploadImage(
    accessToken: string,
    input: { bytes: Uint8Array, mimeType: string, filename?: string },
  ): Promise<{ assetId: string, url: string }> {
    const ext = input.mimeType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png'
    const filename = input.filename || `post.${ext}`

    const leaseBody = new URLSearchParams({
      filepath: filename,
      mimetype: input.mimeType || 'image/png',
    })
    const lease = await this.requestJson<{
      args?: { action?: string, fields?: Array<{ name: string, value: string }> }
      asset?: { asset_id?: string }
    }>(`${REDDIT_API_ORIGIN}/api/media/asset.json`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: leaseBody.toString(),
    })

    const rawAction = lease?.args?.action
    const fields = lease?.args?.fields
    const assetId = lease?.asset?.asset_id
    if (!rawAction || !Array.isArray(fields) || !assetId || !REDDIT_ASSET_ID.test(assetId))
      throw new RedditApiError('Reddit did not return a valid media upload lease.', 502)

    const uploadUrl = rawAction.startsWith('//') ? `https:${rawAction}` : rawAction
    let parsedUploadUrl: URL
    try {
      parsedUploadUrl = new URL(uploadUrl)
    }
    catch {
      throw new RedditApiError('Reddit returned an invalid media upload URL.', 502)
    }
    if (parsedUploadUrl.protocol !== 'https:' || parsedUploadUrl.username || parsedUploadUrl.password || outboundUrlProblem(parsedUploadUrl.toString()))
      throw new RedditApiError('Reddit returned an unsafe media upload URL.', 502)

    const form = new FormData()
    for (const field of fields) form.append(field.name, field.value)
    form.append('file', new File([Uint8Array.from(input.bytes)], filename, { type: input.mimeType || 'image/png' }))

    let uploadRes: Response
    if (this.fetcher === fetch) {
      try {
        uploadRes = await fetchPublicUrl(parsedUploadUrl.toString(), {
          method: 'POST',
          body: form,
        }, {
          maxRedirects: 0,
          timeoutMs: this.timeoutMs,
          maxBytes: MAX_RESPONSE_BYTES,
        })
      }
      catch (error) {
        if (error instanceof OutboundUrlError)
          throw new RedditApiError('Reddit returned an unsafe media upload URL.', 502)
        throw error
      }
    }
    else {
      uploadRes = await this.fetchWithTimeout(parsedUploadUrl.toString(), {
        method: 'POST',
        body: form,
      })
    }
    if (!uploadRes.ok)
      throw new RedditApiError(`Reddit rejected the uploaded image (${uploadRes.status}).`, uploadRes.status)

    const key = fields.find(f => f.name === 'key')?.value
    const resolvedExt = key?.match(/\.([a-z0-9]+)$/i)?.[1] || ext
    return {
      assetId,
      url: `https://i.redd.it/${assetId}.${resolvedExt}`,
    }
  }

  async publish(credentials: SocialIdentityCredentials, input: RedditPublishInput): Promise<RedditPublishedPost> {
    const accessToken = credentials.accessToken
    if (!accessToken)
      throw new RedditApiError('Reddit account is missing an access token.', 401)

    const redditOpts = input.reddit ?? {}
    const targetSubreddit = redditOpts.subreddit
      ? normalizeRedditSubreddit(redditOpts.subreddit)
      : (credentials.handle ? normalizeRedditSubreddit(`u/${credentials.handle.replace(/^u\//i, '')}`) : '')
    if (!targetSubreddit)
      throw new RedditApiError('Choose a subreddit before publishing to Reddit.', 422)

    const extracted = blogArticle(input.text, input.title)
    const cleanBody = stripBlogFontMarkers(extracted.body).trim()
    const title = trimTitle(input.title?.trim() || extracted.title || stripBlogFontMarkers(input.text))
    if (!title)
      throw new RedditApiError('Reddit posts require a title.', 422)

    const firstMedia = input.media?.find(item => item.bytes?.length || item.url)
    const linkUrl = (redditOpts.url || (redditOpts.kind === 'link' ? input.external?.uri : '') || '').trim()

    const params = new URLSearchParams({
      api_type: 'json',
      sr: targetSubreddit,
      title,
      resubmit: 'true',
      sendreplies: 'true',
    })

    if (redditOpts.flairId) params.set('flair_id', redditOpts.flairId)
    if (redditOpts.flairText) params.set('flair_text', redditOpts.flairText)
    if (redditOpts.nsfw) params.set('nsfw', 'true')
    if (redditOpts.spoiler) params.set('spoiler', 'true')

    if (redditOpts.kind === 'link' || (!firstMedia && linkUrl)) {
      if (!linkUrl)
        throw new RedditApiError('Enter a destination URL for a Reddit link post.', 422)
      const safeLinkUrl = sanitizeRedditHttpUrl(linkUrl)
      if (!safeLinkUrl)
        throw new RedditApiError('Enter a valid http or https URL for a Reddit link post.', 422)
      params.set('kind', 'link')
      params.set('url', safeLinkUrl)
    }
    else if (firstMedia?.bytes?.length) {
      const uploaded = await this.uploadImage(accessToken, {
        bytes: firstMedia.bytes,
        mimeType: firstMedia.mimeType || 'image/png',
      })
      params.set('kind', 'image')
      params.set('url', uploaded.url)
      if (cleanBody) params.set('text', cleanBody)
    }
    else if (firstMedia?.url) {
      const safeMediaUrl = sanitizeRedditHttpUrl(firstMedia.url)
      if (!safeMediaUrl)
        throw new RedditApiError('Enter a valid http or https image URL for Reddit.', 422)
      params.set('kind', 'link')
      params.set('url', safeMediaUrl)
    }
    else {
      params.set('kind', 'self')
      params.set('text', cleanBody)
    }

    const res = await this.requestJson<{
      json?: { data?: { id?: string, name?: string, url?: string } }
    }>(`${REDDIT_API_ORIGIN}/api/submit`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    })

    const data = res?.json?.data
    const fullname = data?.name || (data?.id ? redditFullname(data.id) : '')
    if (!fullname)
      throw new RedditApiError('Reddit did not return the created post ID.', 502)

    const fallbackUrl = `https://www.reddit.com/comments/${encodeURIComponent(fullname.replace(/^t3_/, ''))}`
    const permalink = sanitizeRedditHttpUrl(data?.url) || fallbackUrl
    return {
      provider: 'reddit',
      uri: fullname,
      cid: data?.id || fullname.replace(/^t3_/, ''),
      url: permalink,
    }
  }

  async deletePost(credentials: SocialIdentityCredentials, ref: RemotePostRef): Promise<void> {
    const accessToken = credentials.accessToken
    if (!accessToken)
      throw new RedditApiError('Reddit account is missing an access token.', 401)
    const id = redditFullname(ref.uri)
    if (!id) throw new RedditApiError('Missing Reddit post ID to delete.', 422)

    const body = new URLSearchParams({ id })
    await this.requestJson(`${REDDIT_API_ORIGIN}/api/del`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    })
  }

  async listAuthoredPosts(
    credentials: SocialIdentityCredentials,
    cursor?: string,
    limit = 100,
  ): Promise<AuthoredPostPage> {
    const accessToken = credentials.accessToken
    const username = credentials.handle?.replace(/^u\//i, '').trim()
    if (!accessToken || !username)
      throw new RedditApiError('Reddit account is missing credentials.', 401)

    const params = new URLSearchParams({
      limit: String(Math.min(100, Math.max(1, limit))),
      raw_json: '1',
    })
    if (cursor) params.set('after', cursor)

    const data = await this.requestJson<{
      data?: {
        after?: string | null
        children?: Array<{
          data?: {
            name?: string
            id?: string
            title?: string
            selftext?: string
            permalink?: string
            created_utc?: number
          }
        }>
      }
    }>(`${REDDIT_API_ORIGIN}/user/${encodeURIComponent(username)}/submitted?${params.toString()}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    })

    const posts: AuthoredPost[] = (data?.data?.children ?? [])
      .map(child => child.data)
      .filter((item): item is NonNullable<typeof item> => Boolean(item?.name || item?.id))
      .map((item) => {
        const safePath = sanitizeRedditPermalink(item.permalink)
        return {
          uri: item.name || redditFullname(item.id!),
          cid: item.id,
          text: [item.title, item.selftext].filter(Boolean).join('\n\n'),
          postedAt: typeof item.created_utc === 'number'
            ? new Date(item.created_utc * 1000).toISOString()
            : new Date().toISOString(),
          url: safePath ? `https://www.reddit.com${safePath}` : undefined,
        }
      })

    return {
      posts,
      cursor: data?.data?.after || undefined,
    }
  }

  async metrics(credentials: SocialIdentityCredentials, uris: string[]): Promise<RedditPostMetrics[]> {
    const accessToken = credentials.accessToken
    if (!accessToken || !uris.length) return []

    const results: RedditPostMetrics[] = []
    for (let i = 0; i < uris.length; i += 100) {
      const batch = uris.slice(i, i + 100)
      const byFullname = new Map(batch.map(uri => [redditFullname(uri), uri]))
      const ids = [...byFullname.keys()].filter(Boolean)
      if (!ids.length) continue

      const data = await this.requestJson<{
        data?: { children?: Array<{ data?: { name?: string, score?: number, ups?: number, num_comments?: number, num_crossposts?: number } }> }
      }>(`${REDDIT_API_ORIGIN}/api/info?id=${encodeURIComponent(ids.join(','))}&raw_json=1`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      })

      for (const child of data?.data?.children ?? []) {
        const item = child.data
        if (!item?.name) continue
        const originalUri = byFullname.get(item.name) ?? item.name
        results.push({
          uri: originalUri,
          likes: Math.max(0, Number(item.score ?? item.ups ?? 0)),
          replies: Math.max(0, Number(item.num_comments ?? 0)),
          reposts: Math.max(0, Number(item.num_crossposts ?? 0)),
        })
      }
    }
    return results
  }
}
