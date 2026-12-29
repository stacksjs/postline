import process from 'node:process'
import { fetchPublicUrl, OutboundUrlError, outboundUrlProblem } from '@stacksjs/security'
import { UserFacingError } from '../../../Support/Http/user-error'
import { workspaceFetchErrors, workspaceText } from '../../../Support/Localization/workspace'

const DEFAULT_TIMEOUT_MS = 20_000
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024

export interface OpenTimesCredentials {
  siteUrl: string
  accessToken: string
}

export interface OpenTimesPublicationInfo {
  id: number
  name: string
  slug: string
  tagline: string | null
  domain: string | null
  siteUrl: string
  publicUrl: string
  listed: boolean
}

export interface OpenTimesUploadedMedia {
  filename: string
  url: string
  path: string
  mimeType: string
}

export interface OpenTimesPostPayload {
  title: string
  body: string
  excerpt?: string | null
  slug?: string | null
  status?: 'draft' | 'published' | 'archived'
  access?: 'free' | 'paid'
  previewChars?: number
  tags?: string[]
  category?: string | null
  imageUrl?: string | null
  sendNewsletter?: boolean
  externalSourceId?: string | null
}

export interface OpenTimesRemotePost {
  id: number
  uuid: string
  title: string
  slug: string
  status: 'draft' | 'published' | 'archived'
  access: 'free' | 'paid'
  url: string | null
  path: string
  publishedAt: string | null
}

export class OpenTimesApiError extends Error {
  readonly status: number
  readonly retryAfter?: string | null
  readonly body?: string

  constructor(message: string, status: number, retryAfter?: string | null, body?: string) {
    super(message)
    this.name = 'OpenTimesApiError'
    this.status = status
    this.retryAfter = retryAfter
    this.body = body
  }
}

export function allowLocalOpenTimesUrls(): boolean {
  const flag = String(process.env.POSTLINE_ALLOW_LOCAL_OPENTIMES || '').toLowerCase()
  if (flag === '1' || flag === 'true' || flag === 'on') return true
  if (flag === '0' || flag === 'false' || flag === 'off') return false
  return process.env.NODE_ENV === 'test' || process.env.APP_ENV === 'local'
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1'
}

/**
 * Normalize an Open Times site address to its clean origin (`https://theopentimes.org`).
 * Rejects embedded credentials, non-http(s) schemes, and loopback/http hosts unless
 * `allowLocal` is enabled for local development or automated tests.
 */
export function normalizeOpenTimesSiteUrl(raw: string, options: { allowLocal?: boolean } = {}): string {
  const trimmed = String(raw || '').trim()
  if (!trimmed)
    throw new Error('Enter your Open Times site URL (for example, https://theopentimes.org).')

  const allowLocal = options.allowLocal ?? allowLocalOpenTimesUrls()
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
  const candidate = hasScheme
    ? trimmed
    : (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(trimmed) ? `http://${trimmed}` : `https://${trimmed}`)

  let parsed: URL
  try {
    parsed = new URL(candidate)
  }
  catch {
    throw new Error('That does not look like a valid Open Times site URL.')
  }

  if (parsed.username || parsed.password)
    throw new Error('Remove credentials from the Open Times site URL.')

  const loopback = isLoopbackHost(parsed.hostname)
  if (loopback) {
    if (!allowLocal)
      throw new Error('Open Times site URL must be a public HTTPS address.')
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
      throw new Error('Open Times site URL must use http or https.')
  }
  else {
    if (parsed.protocol !== 'https:')
      throw new Error('Open Times site URL must use https://.')
    if (!parsed.hostname.includes('.'))
      throw new Error('That does not look like a valid Open Times site URL.')
    if (outboundUrlProblem(parsed.origin))
      throw new Error('Open Times site URL must be a public HTTPS address.')
  }

  return parsed.origin
}

export function sanitizeOpenTimesRemoteUrl(
  raw: unknown,
  options: { allowLocal?: boolean } = {},
): string | null {
  const value = String(raw ?? '').trim()
  if (!value || /[\s\0|]/.test(value)) return null
  const allowLocal = options.allowLocal ?? allowLocalOpenTimesUrls()
  let parsed: URL
  try {
    parsed = new URL(value)
  }
  catch {
    return null
  }
  if (parsed.username || parsed.password) return null
  const loopback = isLoopbackHost(parsed.hostname)
  if (loopback) {
    if (!allowLocal) return null
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  }
  else {
    if (parsed.protocol !== 'https:' || outboundUrlProblem(parsed.origin)) return null
  }
  return value
}

export function sanitizeOpenTimesRemotePath(raw: unknown): string | null {
  const value = String(raw ?? '').trim()
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\s\0\\<>'"()|]/.test(value))
    return null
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

function errorMessageForStatus(status: number, serverMessage?: string): string {
  const raw = String(serverMessage || '').trim()
  const clean = raw && raw.length <= 300 && !/[{}<>]|\n\s+at /.test(raw) ? raw : ''
  if (status === 401)
    return clean || 'Your Open Times API token was rejected or revoked. Reconnect in Settings → Channels.'
  if (status === 403)
    return clean || 'Your Open Times API token does not have permission for this action.'
  if (status === 404)
    return clean || 'That Open Times post or endpoint could not be found.'
  if (status === 413)
    return clean || 'That image is too large for The Open Times.'
  if (status === 429)
    return clean || 'The Open Times rate limit was reached. Postline will retry shortly.'
  if (status >= 500)
    return clean || 'The Open Times server returned an error. Try again in a moment.'
  return clean || `The Open Times rejected the request (${status}).`
}

export interface OpenTimesDriverOptions {
  fetcher?: typeof fetch
  timeoutMs?: number
  allowLocal?: boolean
}

/**
 * Typed HTTP client for The Open Times Publishing API (`/api/v1/*`).
 *
 * Uses `@stacksjs/security`'s `fetchPublicUrl` (with `maxRedirects: 0`) for
 * non-loopback targets so DNS resolution is pinned to the verified public IP
 * and SSRF redirects or private-network addresses are refused before sending
 * the Bearer token.
 */
export class OpenTimesDriver {
  private readonly fetcher: typeof fetch
  private readonly timeoutMs: number
  private readonly allowLocal?: boolean

  constructor(options: OpenTimesDriverOptions = {}) {
    this.fetcher = options.fetcher ?? fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.allowLocal = options.allowLocal
  }

  private async send<T>(
    creds: OpenTimesCredentials,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    options: { json?: unknown, formData?: FormData, idempotencyKey?: string } = {},
  ): Promise<T> {
    const token = String(creds.accessToken || '').trim()
    if (!token || !/^[\x21-\x7E]+$/.test(token))
      throw new UserFacingError(workspaceText('workspace.networkErrors.openTimesTokenInvalid'))

    const allowLocal = this.allowLocal ?? allowLocalOpenTimesUrls()
    const origin = normalizeOpenTimesSiteUrl(creds.siteUrl, { allowLocal })
    const url = `${origin}${path.startsWith('/') ? path : `/${path}`}`
    const loopback = isLoopbackHost(new URL(origin).hostname)
    const headers = new Headers({
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    })
    if (options.idempotencyKey)
      headers.set('Idempotency-Key', options.idempotencyKey)

    let body: BodyInit | undefined
    if (options.formData) {
      body = options.formData
    }
    else if (options.json !== undefined) {
      headers.set('Content-Type', 'application/json')
      body = JSON.stringify(options.json)
    }

    let res: Response
    if (!loopback && this.fetcher === fetch) {
      try {
        res = await fetchPublicUrl(url, {
          method,
          headers,
          body,
        }, {
          maxRedirects: 0,
          timeoutMs: this.timeoutMs,
          maxBytes: MAX_RESPONSE_BYTES,
        })
      }
      catch (error) {
        if (error instanceof OutboundUrlError) {
          if (error.reason === 'redirects')
            throw new UserFacingError(workspaceText('workspace.networkErrors.openTimesRedirected'))
          if (error.reason === 'too-large')
            throw new OpenTimesApiError('The Open Times returned a response that was too large.', 502)
          if (error.reason === 'unresolvable') {
            throw new UserFacingError(workspaceText('workspace.networkErrors.unreachable', {
              provider: 'The Open Times',
              retry: workspaceText('workspace.networkErrors.tryAgain'),
            }))
          }
          throw new UserFacingError(workspaceFetchErrors.publicAddress)
        }
        if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
          throw new UserFacingError(workspaceText('workspace.networkErrors.openTimesTimedOut'))
        throw new UserFacingError(workspaceText('workspace.networkErrors.unreachable', {
          provider: 'The Open Times',
          retry: workspaceText('workspace.networkErrors.tryAgain'),
        }))
      }
    }
    else {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(new Error('Open Times request timed out.')), this.timeoutMs)
      try {
        res = await this.fetcher(url, {
          method,
          headers,
          body,
          redirect: 'error',
          signal: controller.signal,
        })
      }
      catch (error) {
        if (controller.signal.aborted)
          throw new UserFacingError(workspaceText('workspace.networkErrors.openTimesTimedOut'))
        const msg = error instanceof Error ? error.message : String(error)
        if (/redirect/i.test(msg))
          throw new UserFacingError(workspaceText('workspace.networkErrors.openTimesRedirected'))
        throw new UserFacingError(workspaceText('workspace.networkErrors.unreachable', {
          provider: 'The Open Times',
          retry: workspaceText('workspace.networkErrors.tryAgain'),
        }))
      }
      finally {
        clearTimeout(timer)
      }
    }

    const rawBody = await readCappedText(res, MAX_RESPONSE_BYTES)
    let payload: { ok?: boolean, data?: T, error?: string } = {}
    if (rawBody) {
      try {
        payload = JSON.parse(rawBody) as { ok?: boolean, data?: T, error?: string }
      }
      catch {}
    }
    if (!res.ok || payload.ok === false) {
      throw new OpenTimesApiError(
        errorMessageForStatus(res.status, payload.error),
        res.status,
        res.headers.get('retry-after'),
        rawBody,
      )
    }
    return payload.data as T
  }

  async verifyPublication(creds: OpenTimesCredentials): Promise<OpenTimesPublicationInfo> {
    const allowLocal = this.allowLocal ?? allowLocalOpenTimesUrls()
    const origin = normalizeOpenTimesSiteUrl(creds.siteUrl, { allowLocal })
    const data = await this.send<{ publication?: OpenTimesPublicationInfo }>(creds, 'GET', '/api/v1/publication')
    const pub = data?.publication
    if (!pub || !pub.slug || !pub.name)
      throw new OpenTimesApiError('Unexpected response from The Open Times publication endpoint.', 502)
    const slug = String(pub.slug).trim()
    if (!slug || /[\s\0|]/.test(slug))
      throw new OpenTimesApiError('The Open Times returned an invalid publication slug.', 502)
    return {
      ...pub,
      slug,
      siteUrl: sanitizeOpenTimesRemoteUrl(pub.siteUrl, { allowLocal }) || origin,
      publicUrl: sanitizeOpenTimesRemoteUrl(pub.publicUrl, { allowLocal }) || origin,
    }
  }

  async uploadMedia(
    creds: OpenTimesCredentials,
    input: { bytes: Uint8Array, mimeType: string, filename?: string, altText?: string },
  ): Promise<OpenTimesUploadedMedia> {
    const allowLocal = this.allowLocal ?? allowLocalOpenTimesUrls()
    const ext = input.mimeType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png'
    const filename = input.filename || `image.${ext}`
    const form = new FormData()
    form.set('file', new File([Uint8Array.from(input.bytes)], filename, { type: input.mimeType }))
    if (input.altText) form.set('alt_text', input.altText)

    const data = await this.send<OpenTimesUploadedMedia>(creds, 'POST', '/api/v1/media', { formData: form })
    const safeUrl = sanitizeOpenTimesRemoteUrl(data?.url, { allowLocal })
    if (!safeUrl)
      throw new OpenTimesApiError('The Open Times did not return a valid image URL.', 502)
    return {
      ...data,
      url: safeUrl,
      path: sanitizeOpenTimesRemotePath(data.path) ?? '',
    }
  }

  async createPost(
    creds: OpenTimesCredentials,
    input: OpenTimesPostPayload,
    options: { idempotencyKey?: string } = {},
  ): Promise<OpenTimesRemotePost> {
    const allowLocal = this.allowLocal ?? allowLocalOpenTimesUrls()
    const data = await this.send<{ post?: OpenTimesRemotePost }>(creds, 'POST', '/api/v1/posts', {
      json: input,
      idempotencyKey: options.idempotencyKey,
    })
    if (!data?.post?.id)
      throw new OpenTimesApiError('The Open Times did not return a created post.', 502)
    return {
      ...data.post,
      path: sanitizeOpenTimesRemotePath(data.post.path) ?? '/',
      url: sanitizeOpenTimesRemoteUrl(data.post.url, { allowLocal }),
    }
  }

  async updatePost(
    creds: OpenTimesCredentials,
    remotePostId: string | number,
    input: Partial<OpenTimesPostPayload>,
  ): Promise<OpenTimesRemotePost> {
    const allowLocal = this.allowLocal ?? allowLocalOpenTimesUrls()
    const id = encodeURIComponent(String(remotePostId))
    const data = await this.send<{ post?: OpenTimesRemotePost }>(creds, 'PATCH', `/api/v1/posts/${id}`, {
      json: input,
    })
    if (!data?.post?.id)
      throw new OpenTimesApiError('The Open Times did not return the updated post.', 502)
    return {
      ...data.post,
      path: sanitizeOpenTimesRemotePath(data.post.path) ?? '/',
      url: sanitizeOpenTimesRemoteUrl(data.post.url, { allowLocal }),
    }
  }

  async deletePost(creds: OpenTimesCredentials, remotePostId: string | number): Promise<{ deleted: boolean }> {
    const id = encodeURIComponent(String(remotePostId))
    return await this.send<{ deleted: boolean }>(creds, 'DELETE', `/api/v1/posts/${id}`)
  }
}
