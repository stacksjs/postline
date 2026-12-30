/* eslint-disable */
/**
 * Stacks API client, generated from OpenAPI.
 * Do not edit; run buddy generate:openapi.
 * No imports or dependencies.
 */


export type ApiResult<T> =
  | { ok: true, status: number, data: T, headers: Headers }
  | { ok: false, status: number, error: unknown, headers: Headers }

export interface ClientConfig {
  baseUrl: string
  token?: string
  headers?: Record<string, string>
  fetch?: typeof fetch
}
export interface RequestOptions {
  signal?: AbortSignal
  headers?: Record<string, string>
  /** Select one of the operation's declared request media types. */
  contentType?: string
}
interface Parameter {
  name: string
  in: string
  required: boolean
  group?: string
  style?: string
  explode?: boolean
}
interface BodyDescription { required: boolean, content: string[] }

function parameterValue(input: Record<string, unknown>, parameter: Parameter): unknown {
  const fields = parameter.group ? input[parameter.group] : input
  if (parameter.in === 'header' && fields && typeof fields === 'object') {
    const entries = Object.entries(fields).filter(([key]) => key.toLowerCase() === parameter.name.toLowerCase())
    return entries.at(-1)?.[1]
  }
  return fields && typeof fields === 'object' && Object.hasOwn(fields, parameter.name)
    ? (fields as Record<string, unknown>)[parameter.name] : undefined
}
function scalar(value: unknown): string {
  if (typeof value === 'object' && value !== null) throw new TypeError('Nested parameter values require an explicit supported serialization')
  return String(value)
}
function queryParameter(url: URL, parameter: Parameter, value: unknown): void {
  const style = parameter.style ?? 'form'
  const explode = parameter.explode ?? style === 'form'
  if (style === 'deepObject') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('deepObject requires an object')
    for (const [key, item] of Object.entries(value)) url.searchParams.append(parameter.name + '[' + key + ']', scalar(item))
  }
  else if (Array.isArray(value)) {
    if (style === 'form' && explode) {
      for (const item of value) url.searchParams.append(parameter.name, scalar(item))
    }
    else url.searchParams.append(parameter.name, value.map(scalar).join(style === 'spaceDelimited' ? ' ' : style === 'pipeDelimited' ? '|' : ','))
  }
  else if (value && typeof value === 'object') {
    if (style !== 'form') throw new TypeError('Object queries require form or deepObject style')
    if (explode) for (const [key, item] of Object.entries(value)) url.searchParams.append(key, scalar(item))
    else url.searchParams.append(parameter.name, Object.entries(value).flatMap(([key, item]) => [key, scalar(item)]).join(','))
  }
  else url.searchParams.append(parameter.name, scalar(value))
}
function simpleParameter(value: unknown, explode: boolean, encode: (value: string) => string): string {
  if (Array.isArray(value)) return value.map(item => encode(scalar(item))).join(',')
  if (value && typeof value === 'object') return Object.entries(value).map(([key, item]) => encode(key) + (explode ? '=' : ',') + encode(scalar(item))).join(',')
  return encode(scalar(value))
}
function buildUrl(config: ClientConfig, route: string, input: Record<string, unknown>, parameters: Parameter[], headers: Headers): string {
  const path = new Map<string, string>()
  for (const parameter of parameters) {
    const value = parameterValue(input, parameter)
    if (value === undefined || value === null) {
      if (parameter.required) throw new TypeError('Missing required ' + parameter.in + ' parameter: ' + parameter.name)
      continue
    }
    if (parameter.in === 'path') {
      const segment = simpleParameter(value, parameter.explode ?? false, encodeURIComponent)
      if (segment === '.' || segment === '..') throw new TypeError('Dot-only path parameters are not allowed')
      path.set(parameter.name, segment)
    }
    else if (parameter.in === 'header') headers.set(parameter.name, simpleParameter(value, parameter.explode ?? false, value => value))
  }
  const filled = route.replace(/\{([^{}]+)\}/g, (_, key: string) => {
    const value = path.get(key)
    if (value === undefined) throw new TypeError('Missing path parameter: ' + key)
    return value
  })
  const url = new URL(filled.replace(/^\/+/, ''), config.baseUrl.endsWith('/') ? config.baseUrl : config.baseUrl + '/')
  for (const parameter of parameters) {
    const value = parameterValue(input, parameter)
    if (parameter.in === 'query' && value !== undefined && value !== null) queryParameter(url, parameter, value)
  }
  return url.toString()
}
function isJson(type: string): boolean { return type === 'application/json' || type.endsWith('+json') }
function mediaType(type: string): string { return type.split(';')[0]!.trim().toLowerCase() }
function requestBody(value: unknown, description: BodyDescription | null, headers: Headers, options?: RequestOptions): BodyInit | undefined {
  if (!description) return undefined
  if (value === undefined) {
    if (description.required) throw new TypeError('Missing required request body')
    return undefined
  }
  const declared = description.content
  const selected = options?.contentType ?? headers.get('content-type') ?? declared.find(isJson) ?? declared[0]
  if (!selected || !declared.some(type => mediaType(type) === mediaType(selected))) throw new TypeError('Request media type is not declared by this operation')
  const type = mediaType(selected)
  headers.set('content-type', selected)
  if (isJson(type)) return JSON.stringify(value)
  if (type === 'application/x-www-form-urlencoded' || type === 'multipart/form-data') {
    if (type === 'multipart/form-data' && value instanceof FormData) { headers.delete('content-type'); return value }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Form bodies require an object')
    if (type === 'application/x-www-form-urlencoded') {
      const form = new URLSearchParams()
      for (const [name, field] of Object.entries(value)) {
        for (const item of Array.isArray(field) ? field : [field]) if (item != null) form.append(name, scalar(item))
      }
      return form.toString()
    }
    const form = new FormData()
    for (const [name, field] of Object.entries(value)) {
      for (const item of Array.isArray(field) ? field : [field]) {
        if (item == null) continue
        form.append(name, item instanceof Blob ? item : typeof item === 'object' ? JSON.stringify(item) : String(item))
      }
    }
    headers.delete('content-type')
    return form
  }
  if (value instanceof Blob || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return value as BodyInit
  if (typeof value === 'string') return value
  throw new TypeError('Non-JSON request bodies require text or binary data')
}
async function request<T>(config: ClientConfig, method: string, route: string, input: Record<string, unknown>, parameters: Parameter[], description: BodyDescription | null, accept: string, binary: string[], options?: RequestOptions): Promise<ApiResult<T>> {
  const headers = new Headers({ Accept: accept })
  for (const [name, value] of Object.entries(config.headers ?? {})) headers.set(name, value)
  if (config.token) headers.set('authorization', 'Bearer ' + config.token)
  for (const [name, value] of Object.entries(options?.headers ?? {})) headers.set(name, value)
  const url = buildUrl(config, route, input, parameters, headers)
  const body = requestBody(input.body, description, headers, options)
  const response = await (config.fetch ?? fetch)(url, { method, headers, body, signal: options?.signal })
  const type = mediaType(response.headers.get('content-type') ?? '')
  let parsed: unknown
  if (method === 'HEAD' || response.status === 204 || response.status === 205) parsed = null
  else if (binary.includes(type)) parsed = await response.blob()
  else {
    const text = await response.text()
    // Keep malformed JSON available as evidence, without parsing other media as JSON.
    if (!text.length) parsed = type.startsWith('text/') ? '' : null
    else if (isJson(type)) { try { parsed = JSON.parse(text) } catch { parsed = text } }
    else parsed = text
  }
  return response.ok
    ? { ok: true, status: response.status, data: parsed as T, headers: response.headers }
    : { ok: false, status: response.status, error: parsed, headers: response.headers }
}

export interface components {
  schemas: {

  }
  requestSchemas: {

  }
}

export function createClient(config: ClientConfig) {
  return {
    config,
  /**
   * GET /_stacks/email/unsubscribe/{token}
   */
  getStacksEmailUnsubscribeToken(input: { "token": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/_stacks/email/unsubscribe/{token}", input ?? {}, [{"name":"token","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /_stacks/email/unsubscribe/{token}
   */
  postStacksEmailUnsubscribeToken(input: { "token": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/_stacks/email/unsubscribe/{token}", input ?? {}, [{"name":"token","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /_stacks/mail/preview
   */
  getStacksMailPreview(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/_stacks/mail/preview", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /_stacks/mail/preview/{name}
   */
  getStacksMailPreviewName(input: { "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/_stacks/mail/preview/{name}", input ?? {}, [{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /_stacks/mail/preview/{name}/raw
   */
  getStacksMailPreviewNameRaw(input: { "name": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/_stacks/mail/preview/{name}/raw", input ?? {}, [{"name":"name","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/auth/passkeys
   */
  getAuthPasskeys(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/auth/passkeys", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/auth/passkeys/authentication
   */
  postAuthPasskeysAuthentication(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/auth/passkeys/authentication", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/auth/passkeys/authentication/options
   */
  postAuthPasskeysAuthenticationOptions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/auth/passkeys/authentication/options", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/auth/passkeys/registration
   */
  postAuthPasskeysRegistration(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/auth/passkeys/registration", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/auth/passkeys/registration/options
   */
  postAuthPasskeysRegistrationOptions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/auth/passkeys/registration/options", {}, [], null, "application/json", [], options)
  },

  /**
   * DELETE /api/auth/passkeys/{id}
   */
  deleteAuthPasskeysId(input: { "id": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "DELETE", "/api/auth/passkeys/{id}", input ?? {}, [{"name":"id","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/auth/two-factor
   */
  getAuthTwoFactor(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/auth/two-factor", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/auth/two-factor/disable
   */
  postAuthTwoFactorDisable(input: { body: { "password": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/auth/two-factor/disable", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/auth/two-factor/enable
   */
  postAuthTwoFactorEnable(input: { body: { "code": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/auth/two-factor/enable", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/auth/two-factor/recovery-codes
   */
  postAuthTwoFactorRecoveryCodes(input: { body: { "code": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/auth/two-factor/recovery-codes", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/auth/two-factor/setup
   */
  postAuthTwoFactorSetup(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/auth/two-factor/setup", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/auth/two-factor/verify
   */
  postAuthTwoFactorVerify(input: { body: { "challenge_token": string; "code": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/auth/two-factor/verify", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/csrf
   */
  getCsrf(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/csrf", {}, [], null, "application/json", [], options)
  },

  /**
   * email.unsubscribe
   */
  emailUnsubscribe(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/email/unsubscribe", {}, [], null, "application/json", [], options)
  },

  /**
   * email.unsubscribe
   */
  emailUnsubscribePost(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/email/unsubscribe", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/login
   */
  postLogin(input: { body: { "email": string; "password": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/login", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/logout
   */
  postLogout(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/logout", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/logout-all
   */
  postLogoutAll(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/logout-all", {}, [], null, "application/json", [], options)
  },

  /**
   * newsletter.webhooks
   */
  newsletterWebhooks(input: { "provider": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/newsletter/webhooks/{provider}", input ?? {}, [{"name":"provider","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/accounts
   */
  getPostlineAccounts(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/accounts", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/accounts/default
   */
  postPostlineAccountsDefault(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/accounts/default", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/accounts/disconnect
   */
  postPostlineAccountsDisconnect(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/accounts/disconnect", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/activity
   */
  getPostlineActivity(input?: { "before"?: string; "limit"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/activity", input ?? {}, [{"name":"before","in":"query","required":false},{"name":"limit","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/alerts
   */
  getPostlineAlerts(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/alerts", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/alerts/read
   */
  postPostlineAlertsRead(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/alerts/read", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/analytics
   */
  getPostlineAnalytics(input?: { "days"?: string; "page"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/analytics", input ?? {}, [{"name":"days","in":"query","required":false},{"name":"page","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/analytics/links
   */
  getPostlineAnalyticsLinks(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/analytics/links", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/analytics/links
   */
  postPostlineAnalyticsLinks(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/analytics/links", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/analytics/links/disable
   */
  postPostlineAnalyticsLinksDisable(input?: { body?: { "code"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/analytics/links/disable", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/blog
   */
  getPostlineBlog(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/blog", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/blog/delete
   */
  postPostlineBlogDelete(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/blog/delete", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/blog/media
   */
  getPostlineBlogMedia(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/blog/media", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/blog/preview
   */
  postPostlineBlogPreview(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/blog/preview", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/blog/republish
   */
  postPostlineBlogRepublish(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/blog/republish", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/blog/sync
   */
  postPostlineBlogSync(input?: { body?: { "id"?: string; "identity_id"?: string; "connection_id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/blog/sync", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/blog/unpublish
   */
  postPostlineBlogUnpublish(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/blog/unpublish", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/blog/update
   */
  postPostlineBlogUpdate(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/blog/update", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/bluesky/connect
   */
  postPostlineBlueskyConnect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/bluesky/connect", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/bluesky/link-preview
   */
  getPostlineBlueskyLinkPreview(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/bluesky/link-preview", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/bluesky/publish
   */
  postPostlineBlueskyPublish(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/bluesky/publish", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/bluesky/status
   */
  getPostlineBlueskyStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/bluesky/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/bluesky/timeline
   */
  getPostlineBlueskyTimeline(input?: { "limit"?: string; "identity_id"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/bluesky/timeline", input ?? {}, [{"name":"limit","in":"query","required":false},{"name":"identity_id","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/bootstrap
   */
  getPostlineBootstrap(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/bootstrap", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/campaigns
   */
  getPostlineCampaigns(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/campaigns", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/campaigns
   */
  postPostlineCampaigns(input?: { body?: { "id"?: string; "start_date"?: string; "end_date"?: string; "timezone"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/campaigns", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/campaigns/activate
   */
  postPostlineCampaignsActivate(input?: { body?: { "campaign_id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/campaigns/activate", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/campaigns/ai/status
   */
  getPostlineCampaignsAiStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/campaigns/ai/status", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/campaigns/generate
   */
  postPostlineCampaignsGenerate(input?: { body?: { "campaign_id"?: string; "count"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/campaigns/generate", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/campaigns/post
   */
  postPostlineCampaignsPost(input?: { body?: { "campaign_id"?: string; "id"?: string; "position"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/campaigns/post", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/campaigns/post/delete
   */
  postPostlineCampaignsPostDelete(input?: { body?: { "campaign_id"?: string; "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/campaigns/post/delete", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/campaigns/post/move
   */
  postPostlineCampaignsPostMove(input?: { body?: { "campaign_id"?: string; "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/campaigns/post/move", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/composer/presets
   */
  getPostlineComposerPresets(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/composer/presets", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/composer/presets
   */
  postPostlineComposerPresets(input?: { body?: { "uuid"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/composer/presets", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/composer/presets/delete
   */
  postPostlineComposerPresetsDelete(input: { body: { "uuid": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/composer/presets/delete", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/composer/preview
   */
  getPostlineComposerPreview(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/composer/preview", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/composer/preview-link
   */
  postPostlineComposerPreviewLink(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/composer/preview-link", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/desktop-network-consent
   */
  postPostlineDesktopNetworkConsent(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/desktop-network-consent", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/desktop-network-consent/launch
   */
  getPostlineDesktopNetworkConsentLaunch(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/desktop-network-consent/launch", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/desktop/permissions
   */
  postPostlineDesktopPermissions(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/desktop/permissions", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/desktop/reveal-log
   */
  postPostlineDesktopRevealLog(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/desktop/reveal-log", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/desktop/status
   */
  getPostlineDesktopStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/desktop/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/draft-feeds
   */
  getPostlineDraftFeeds(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/draft-feeds", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/draft-feeds
   */
  postPostlineDraftFeeds(input?: { body?: { "includeExisting"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/draft-feeds", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/draft-feeds/check
   */
  postPostlineDraftFeedsCheck(input: { body: { "uuid": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/draft-feeds/check", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/draft-feeds/remove
   */
  postPostlineDraftFeedsRemove(input: { body: { "uuid": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/draft-feeds/remove", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/draft-feeds/state
   */
  postPostlineDraftFeedsState(input: { body: { "uuid": string; "active": boolean } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/draft-feeds/state", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/health
   */
  getPostlineHealth(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/health", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/import/posts
   */
  postPostlineImportPosts(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/import/posts", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/inbox
   */
  getPostlineInbox(input?: { "offset"?: string; "identity_id"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/inbox", input ?? {}, [{"name":"offset","in":"query","required":false},{"name":"identity_id","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/inbox/archive
   */
  postPostlineInboxArchive(input?: { body?: { "conversation_id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/inbox/archive", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/inbox/mentions
   */
  getPostlineInboxMentions(input?: { "offset"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/inbox/mentions", input ?? {}, [{"name":"offset","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/inbox/mentions/read
   */
  postPostlineInboxMentionsRead(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/inbox/mentions/read", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/inbox/mentions/reply
   */
  postPostlineInboxMentionsReply(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/inbox/mentions/reply", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/inbox/mentions/sync
   */
  postPostlineInboxMentionsSync(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/inbox/mentions/sync", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/inbox/read
   */
  postPostlineInboxRead(input?: { body?: { "conversation_id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/inbox/read", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/inbox/reply
   */
  postPostlineInboxReply(input?: { body?: { "conversation_id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/inbox/reply", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/inbox/sync
   */
  postPostlineInboxSync(input?: { body?: { "twitter_identity_id"?: string; "conversation_id"?: string; "older"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/inbox/sync", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/inbox/thread
   */
  getPostlineInboxThread(input?: { "conversation_id"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/inbox/thread", input ?? {}, [{"name":"conversation_id","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/instagram/auth
   */
  getPostlineInstagramAuth(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/instagram/auth", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/instagram/callback
   */
  getPostlineInstagramCallback(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/instagram/callback", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/instagram/connect
   */
  postPostlineInstagramConnect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/instagram/connect", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/instagram/pages
   */
  getPostlineInstagramPages(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/instagram/pages", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/instagram/pages
   */
  postPostlineInstagramPages(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/instagram/pages", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/instagram/status
   */
  getPostlineInstagramStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/instagram/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/linkedin/auth
   */
  getPostlineLinkedinAuth(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/linkedin/auth", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/linkedin/callback
   */
  getPostlineLinkedinCallback(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/linkedin/callback", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/linkedin/connect
   */
  postPostlineLinkedinConnect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/linkedin/connect", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/linkedin/status
   */
  getPostlineLinkedinStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/linkedin/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/listening
   */
  getPostlineListening(input?: { "monitor_id"?: string; "offset"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/listening", input ?? {}, [{"name":"monitor_id","in":"query","required":false},{"name":"offset","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/listening
   */
  postPostlineListening(input?: { body?: { "id"?: string; "twitter_browser_background"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/listening", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/listening/delete
   */
  postPostlineListeningDelete(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/listening/delete", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/listening/read
   */
  postPostlineListeningRead(input?: { body?: { "id"?: string; "monitor_id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/listening/read", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/listening/scan
   */
  postPostlineListeningScan(input?: { body?: { "monitor_id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/listening/scan", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/mastodon/connect
   */
  postPostlineMastodonConnect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/mastodon/connect", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/mastodon/status
   */
  getPostlineMastodonStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/mastodon/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/media
   */
  getPostlineMedia(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/media", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/metrics/sync
   */
  postPostlineMetricsSync(input?: { body?: { "include_x"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/metrics/sync", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/network-apps
   */
  getPostlineNetworkApps(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/network-apps", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/network-apps
   */
  postPostlineNetworkApps(input?: { body?: { "provider"?: string; "public_client"?: string; "organization_pages"?: string; "engagement_metrics"?: string; "direct_messages"?: string; "first_comments"?: string; "threads_cleanup"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/network-apps", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/network-apps/clear
   */
  postPostlineNetworkAppsClear(input?: { body?: { "provider"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/network-apps/clear", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/opentimes/connect
   */
  postPostlineOpentimesConnect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/opentimes/connect", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/opentimes/disconnect
   */
  postPostlineOpentimesDisconnect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/opentimes/disconnect", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/opentimes/status
   */
  getPostlineOpentimesStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/opentimes/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/posting-slots
   */
  getPostlinePostingSlots(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/posting-slots", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/posting-slots
   */
  postPostlinePostingSlots(input?: { body?: { "weekday"?: string; "minute"?: string; "remove"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/posting-slots", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/providers
   */
  getPostlineProviders(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/providers", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/publish
   */
  postPostlinePublish(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/publish", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/purge
   */
  postPostlinePurge(input?: { body?: { "scope"?: string; "providers"?: string; "accounts"?: string; "older_than_days"?: string; "dry_run"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/purge", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/purge/cancel
   */
  postPostlinePurgeCancel(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/purge/cancel", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/purge/preview
   */
  getPostlinePurgePreview(input?: { "scope"?: string; "providers"?: string; "accounts"?: string; "older_than_days"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/purge/preview", input ?? {}, [{"name":"scope","in":"query","required":false},{"name":"providers","in":"query","required":false},{"name":"accounts","in":"query","required":false},{"name":"older_than_days","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/purge/status
   */
  getPostlinePurgeStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/purge/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/queue
   */
  getPostlineQueue(input?: { "calendar_from"?: string; "calendar_to"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/queue", input ?? {}, [{"name":"calendar_from","in":"query","required":false},{"name":"calendar_to","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/queue
   */
  postPostlineQueue(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/queue", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/queue/delete
   */
  postPostlineQueueDelete(input?: { body?: { "ids"?: string; "id"?: string; "undo"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/queue/delete", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/queue/delete-x-browser-post
   */
  postPostlineQueueDeleteXBrowserPost(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/queue/delete-x-browser-post", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/queue/first-comment/retry
   */
  postPostlineQueueFirstCommentRetry(input?: { body?: { "target_id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/queue/first-comment/retry", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/queue/image
   */
  getPostlineQueueImage(input: { "id"?: string; "index": number }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/queue/image", input ?? {}, [{"name":"id","in":"query","required":false},{"name":"index","in":"query","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/queue/item
   */
  getPostlineQueueItem(input?: { "id"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/queue/item", input ?? {}, [{"name":"id","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/queue/link-x-browser-post
   */
  postPostlineQueueLinkXBrowserPost(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/queue/link-x-browser-post", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/queue/publish-now
   */
  postPostlineQueuePublishNow(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/queue/publish-now", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/queue/reschedule
   */
  postPostlineQueueReschedule(input?: { body?: { "date"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/queue/reschedule", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/queue/undo-delete
   */
  postPostlineQueueUndoDelete(input: { body: { "token": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/queue/undo-delete", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/queue/update
   */
  postPostlineQueueUpdate(input?: { body?: { "id"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/queue/update", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/queue/video
   */
  getPostlineQueueVideo(input?: { "id"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/queue/video", input ?? {}, [{"name":"id","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/recurring-posts
   */
  getPostlineRecurringPosts(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/recurring-posts", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/recurring-posts
   */
  postPostlineRecurringPosts(input?: { body?: { "id"?: string; "uuid"?: string; "withoutImages"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/recurring-posts", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/reddit/auth
   */
  getPostlineRedditAuth(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/reddit/auth", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/reddit/callback
   */
  getPostlineRedditCallback(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/reddit/callback", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/reddit/connect
   */
  postPostlineRedditConnect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/reddit/connect", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/reddit/meta
   */
  getPostlineRedditMeta(input?: { "identity_id"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/reddit/meta", input ?? {}, [{"name":"identity_id","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/reddit/status
   */
  getPostlineRedditStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/reddit/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/settings/ai
   */
  getPostlineSettingsAi(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/settings/ai", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/settings/ai
   */
  postPostlineSettingsAi(input?: { body?: { "clearKey"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/settings/ai", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/settings/delete-everything
   */
  postPostlineSettingsDeleteEverything(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/settings/delete-everything", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/settings/export
   */
  getPostlineSettingsExport(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/settings/export", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/settings/import
   */
  postPostlineSettingsImport(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/settings/import", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/settings/retention
   */
  getPostlineSettingsRetention(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/settings/retention", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/settings/retention
   */
  postPostlineSettingsRetention(input?: { body?: { "enabled"?: string; "acknowledged"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/settings/retention", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/settings/workspace
   */
  getPostlineSettingsWorkspace(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/settings/workspace", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/settings/workspace
   */
  postPostlineSettingsWorkspace(input?: { body?: { "timezone"?: string; "shareMediaByTunnel"?: string; "publishingPaused"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/settings/workspace", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/setup/availability
   */
  getPostlineSetupAvailability(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/setup/availability", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/setup/post-status
   */
  getPostlineSetupPostStatus(input?: { "id"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/setup/post-status", input ?? {}, [{"name":"id","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/system
   */
  getPostlineSystem(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/system", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/threads/auth
   */
  getPostlineThreadsAuth(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/threads/auth", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/threads/callback
   */
  getPostlineThreadsCallback(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/threads/callback", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/threads/connect
   */
  postPostlineThreadsConnect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/threads/connect", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/threads/status
   */
  getPostlineThreadsStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/threads/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/timeline/blogs
   */
  getPostlineTimelineBlogs(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/timeline/blogs", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/timeline/blogs
   */
  postPostlineTimelineBlogs(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/timeline/blogs", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/timeline/blogs/remove
   */
  postPostlineTimelineBlogsRemove(input: { body: { "uuid": string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/timeline/blogs/remove", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/timeline/blogs/sync
   */
  postPostlineTimelineBlogsSync(input?: { body?: { "uuid"?: string; "force"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/timeline/blogs/sync", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/timeline/blogs/update
   */
  postPostlineTimelineBlogsUpdate(input: { body: { "uuid": string; "active"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/timeline/blogs/update", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * POST /api/postline/timeline/entries/interact
   */
  postPostlineTimelineEntriesInteract(input: { body: { "uuid": string; "read"?: string; "bookmarked"?: string; "opened"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/timeline/entries/interact", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/timeline/feed
   */
  getPostlineTimelineFeed(input?: { "blog"?: string; "unread"?: string; "limit"?: string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/timeline/feed", input ?? {}, [{"name":"blog","in":"query","required":false},{"name":"unread","in":"query","required":false},{"name":"limit","in":"query","required":false}], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/timeline/opml
   */
  getPostlineTimelineOpml(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/timeline/opml", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/timeline/opml
   */
  postPostlineTimelineOpml(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/timeline/opml", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/timeline/preferences
   */
  postPostlineTimelinePreferences(input?: { body?: { "include_read"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/timeline/preferences", input ?? {}, [], {"required":false,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/postline/twitter/auth
   */
  getPostlineTwitterAuth(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/twitter/auth", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/twitter/browser-session
   */
  getPostlineTwitterBrowserSession(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/twitter/browser-session", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/twitter/browser-session
   */
  postPostlineTwitterBrowserSession(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/twitter/browser-session", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/twitter/browser-session/composer-check
   */
  postPostlineTwitterBrowserSessionComposerCheck(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/twitter/browser-session/composer-check", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/twitter/browser-session/listening
   */
  postPostlineTwitterBrowserSessionListening(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/twitter/browser-session/listening", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/twitter/browser-session/listening-check
   */
  postPostlineTwitterBrowserSessionListeningCheck(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/twitter/browser-session/listening-check", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/twitter/browser-session/messages
   */
  postPostlineTwitterBrowserSessionMessages(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/twitter/browser-session/messages", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/twitter/browser-session/metrics
   */
  postPostlineTwitterBrowserSessionMetrics(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/twitter/browser-session/metrics", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/twitter/browser-session/publish
   */
  postPostlineTwitterBrowserSessionPublish(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/twitter/browser-session/publish", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/twitter/browser-session/purge
   */
  postPostlineTwitterBrowserSessionPurge(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/twitter/browser-session/purge", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/twitter/callback
   */
  getPostlineTwitterCallback(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/twitter/callback", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/twitter/connect
   */
  postPostlineTwitterConnect(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/twitter/connect", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/twitter/status
   */
  getPostlineTwitterStatus(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/twitter/status", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/unread
   */
  getPostlineUnread(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/unread", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /api/postline/v1/posts
   */
  postPostlineV1Posts(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/postline/v1/posts", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/postline/workspace/connection
   */
  getPostlineWorkspaceConnection(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/postline/workspace/connection", {}, [], null, "application/json", [], options)
  },

  /**
   * GET /api/r/{code}
   */
  getRCode(input: { "code": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/r/{code}", input ?? {}, [{"name":"code","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * HEAD /api/r/{code}
   */
  headRCode(input: { "code": string }, options?: RequestOptions): Promise<ApiResult<null>> {
    return request(config, "HEAD", "/api/r/{code}", input ?? {}, [{"name":"code","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * POST /api/register
   */
  postRegister(input: { body: { "email"?: string; "password": string; "name"?: string } }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/api/register", input ?? {}, [], {"required":true,"content":["application/json"]}, "application/json", [], options)
  },

  /**
   * GET /api/updates/files/{channel}/{target}/{version}/{file}
   */
  getUpdatesFilesChannelTargetVersionFile(input: { "channel": string; "target": string; "version": string; "file": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/updates/files/{channel}/{target}/{version}/{file}", input ?? {}, [{"name":"channel","in":"path","required":true},{"name":"target","in":"path","required":true},{"name":"version","in":"path","required":true},{"name":"file","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /api/updates/{platform}/{arch}
   */
  getUpdatesPlatformArch(input: { "platform": string; "arch": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/api/updates/{platform}/{arch}", input ?? {}, [{"name":"platform","in":"path","required":true},{"name":"arch","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /locale/{locale}
   */
  getLocaleLocale(input: { "locale": string }, options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/locale/{locale}", input ?? {}, [{"name":"locale","in":"path","required":true}], null, "application/json", [], options)
  },

  /**
   * GET /robots.txt
   */
  getRobotsTxt(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "GET", "/robots.txt", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /webhooks/email/mailgun
   */
  postWebhooksEmailMailgun(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/email/mailgun", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /webhooks/email/postmark
   */
  postWebhooksEmailPostmark(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/email/postmark", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /webhooks/email/sendgrid
   */
  postWebhooksEmailSendgrid(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/email/sendgrid", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /webhooks/email/ses
   */
  postWebhooksEmailSes(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/email/ses", {}, [], null, "application/json", [], options)
  },

  /**
   * POST /webhooks/payments
   */
  postWebhooksPayments(options?: RequestOptions): Promise<ApiResult<Record<string, unknown>>> {
    return request(config, "POST", "/webhooks/payments", {}, [], null, "application/json", [], options)
  },
  }
}
export type Client = ReturnType<typeof createClient>
