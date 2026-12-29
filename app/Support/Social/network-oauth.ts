import type { RequestInstance } from '@stacksjs/types'
import type { AppNetwork } from '../../Services/NetworkAppService'
import type { NetworkAuthorization } from './native-network-consent'
import { log } from '@stacksjs/logging'
import { response } from '@stacksjs/router'
import { clearOAuthFlowCookie, consumeOAuthFlow, issueOAuthFlow, readOAuthFlowCookie } from '@stacksjs/socials'
import { providerLabel } from '../../../resources/functions/networks'
import { allowsNativeAppWithoutLogin } from '../Auth/native'
import { publicMessage } from '../Http/action-error'
import { workspaceNetworkConsentText as copy, workspaceText } from '../Localization/workspace'
import { channelsPath } from '../settings-paths'
import { finishNativeNetworkConsent, nativeConsentIsActive, nativeNetworkConsentPage, NETWORK_CONSENT_TTL_MS, networkConsentPurpose } from './native-network-consent'
import { connectionError } from './network-errors'

const SCOPE_ERRORS = new Set(['unauthorized_scope_error', 'invalid_scope', 'invalid_scope_error'])
const CONFIG_ERRORS = new Set(['invalid_client', 'unauthorized_client', 'invalid_redirect_uri', 'invalid_request'])

/** Known OAuth scopes per provider so callback descriptions never reflect untrusted text into the UI. */
const PROVIDER_OAUTH_SCOPES: Readonly<Record<AppNetwork, ReadonlySet<string>>> = {
  linkedin: new Set([
    'openid',
    'profile',
    'email',
    'w_member_social',
    'r_member_social',
    'r_member_social_feed',
    'w_organization_social',
    'r_organization_admin',
    'rw_organization_admin',
    'r_organization_social_feed',
  ]),
  instagram: new Set([
    'instagram_basic',
    'instagram_content_publish',
    'pages_show_list',
    'pages_read_engagement',
    'instagram_manage_insights',
    'instagram_manage_comments',
    'business_management',
  ]),
  threads: new Set([
    'threads_basic',
    'threads_content_publish',
    'threads_manage_insights',
    'threads_delete',
    'threads_manage_replies',
    'threads_read_replies',
  ]),
  twitter: new Set([
    'tweet.read',
    'tweet.write',
    'media.write',
    'users.read',
    'offline.access',
    'dm.read',
    'dm.write',
  ]),
  reddit: new Set([
    'identity',
    'submit',
    'read',
    'edit',
    'history',
    'mysubreddits',
    'flair',
  ]),
}

/** Strip control characters and cap length before writing untrusted callback query parameters to server logs. */
function sanitizeLogFragment(value: string, maxLength: number): string {
  return value.replace(/[\x00-\x1F\x7F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

const OPTIONAL_SCOPE_HINT = /(?:delete|insights|comments|organization|dm\.)/

function extractScopeTokens(text: string): string[] {
  return (text.match(/[a-z0-9_.:-]{1,64}/gi) ?? [])
    .map(token => token.toLowerCase().replace(/^[.:-]+|[.:-]+$/g, ''))
    .filter(Boolean)
}

function findRejectedScope(provider: AppNetwork, description: string, requestedScopes?: readonly string[]): string | undefined {
  const allowed = PROVIDER_OAUTH_SCOPES[provider]
  const requested = new Set((requestedScopes ?? []).map(scope => scope.toLowerCase()))
  const known = (token: string): boolean => allowed.has(token) || requested.has(token)
  const pickBest = (matches: string[]): string | undefined =>
    matches.find(token => requested.has(token) && OPTIONAL_SCOPE_HINT.test(token))
    ?? matches.find(token => OPTIONAL_SCOPE_HINT.test(token))
    ?? matches.find(token => requested.has(token))
    ?? matches[0]

  // Match explicit "scope <name>" or Meta-style "Invalid Scopes: a, b" lists first.
  const listed = description.match(/\bscopes?[\s:]+["']?([a-z0-9_.:-]+(?:\s*,\s*["']?[a-z0-9_.:-]+["']?)*)/i)?.[1]
  if (listed) {
    const matched = [...new Set(extractScopeTokens(listed).filter(known))]
    if (matched.length > 0) return pickBest(matched)
  }

  // Fallback for provider messages that name a structured scope identifier
  // (containing `_`, `.`, or `:`) without the word "scope", avoiding false
  // positives on ordinary English words like "email" or "profile".
  const matched = [...new Set(extractScopeTokens(description).filter(token => /[_.:]/.test(token) && known(token)))]
  return matched.length > 0 ? pickBest(matched) : undefined
}

function explainOAuthCallbackError(provider: AppNetwork, error: string, description: string, requestedScopes?: readonly string[]): string {
  const code = error.trim().toLowerCase()
  const network = providerLabel(provider)
  if (SCOPE_ERRORS.has(code)) {
    const scope = findRejectedScope(provider, description, requestedScopes)
    return scope
      ? workspaceText('workspace.networkConsent.unauthorizedScopeNamed', { network, scope })
      : workspaceText('workspace.networkConsent.unauthorizedScope', { network })
  }
  if (CONFIG_ERRORS.has(code))
    return workspaceText('workspace.networkConsent.appConfigRejected', { network })
  return copy.denied
}

export interface NetworkOAuthExchangeOptions {
  codeVerifier?: string
  testOnly?: boolean
  requestedScopes?: string[]
}

function networkResult(provider: AppNetwork, status: 'connected' | 'tested' | 'error', message?: string): Response {
  const query = new URLSearchParams({ [provider]: status })
  if (message) query.set('message', message)
  return networkOAuthRedirect(channelsPath(query))
}

export function networkOAuthRedirect(location: string, cookie?: string | null): Response {
  const headers = new Headers({
    'Location': location,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  })
  if (cookie) headers.append('Set-Cookie', cookie)
  return new Response(null, { status: 302, headers })
}

export async function workspaceOwner(request: RequestInstance): Promise<number | null | undefined> {
  if (allowsNativeAppWithoutLogin()) return null
  const user = await request.user()
  return user ? Number(user.id) : undefined
}

export async function redirectToNetworkConsent(
  request: RequestInstance,
  provider: AppNetwork,
  prepare: () => Promise<NetworkAuthorization>,
): Promise<Response> {
  const owner = await workspaceOwner(request)
  if (owner === undefined) return response.unauthorized('Unauthorized')
  if (owner === null) return networkResult(provider, 'error', copy.startInApp)

  try {
    const { url, codeVerifier, requestedScopes } = await prepare()
    const testOnly = request.get('test') === '1'
    const authorization = new URL(url)
    const flow = await issueOAuthFlow({
      purpose: networkConsentPurpose(provider, false),
      userId: owner,
      ttlMs: NETWORK_CONSENT_TTL_MS,
      data: { ...(testOnly && { testOnly }), ...(codeVerifier && { codeVerifier }), ...(requestedScopes && { requestedScopes }) },
      cookie: { path: `/api/postline/${provider}/callback` },
    })
    // The driver prepares its authorization parameters, including PKCE. The
    // flow store owns the state that ties those parameters to this browser.
    authorization.searchParams.set('state', flow.state)
    return networkOAuthRedirect(authorization.toString(), flow.cookie)
  }
  catch (error) {
    return networkResult(provider, 'error', publicMessage(connectionError(provider, error), copy.failed))
  }
}

export async function finishNetworkConsent(
  request: RequestInstance,
  provider: AppNetwork,
  exchange: (code: string, options: NetworkOAuthExchangeOptions, owner: number | null) => Promise<unknown>,
): Promise<Response> {
  const owner = await workspaceOwner(request)
  if (owner === undefined) return response.unauthorized('Unauthorized')

  const state = String(request.get('state') || '')
  const native = owner === null
  const cookie = { path: `/api/postline/${provider}/callback`, ...(native && { secure: false }) }
  let nativeConsentId: string | undefined
  let result: Response
  try {
    const flow = await consumeOAuthFlow(state, {
      purpose: networkConsentPurpose(provider, native),
      browserSecret: readOAuthFlowCookie(request.headers.get('cookie'), state),
    })
    if (!flow || flow.userId !== owner) {
      result = networkResult(provider, 'error', copy.wrongBrowser)
    }
    else {
      if (native) {
        const id = flow.data?.nativeConsentId
        if (!nativeConsentIsActive(id, provider)) return nativeNetworkConsentPage(400)
        nativeConsentId = id
      }
      const code = String(request.get('code') || '')
      const oauthError = String(request.get('error') || '').trim()
      const requestedScopes = Array.isArray(flow.data?.requestedScopes)
        ? flow.data.requestedScopes.filter((scope): scope is string => typeof scope === 'string')
        : undefined
      if (oauthError) {
        const oauthDescription = String(request.get('error_description') || '').trim()
        const safeError = sanitizeLogFragment(oauthError, 64)
        const safeDescription = sanitizeLogFragment(oauthDescription, 200)
        log.warn(`[postline] ${provider} oauth callback error: ${safeError}${safeDescription ? ` (${safeDescription})` : ''}`)
        result = networkResult(provider, 'error', explainOAuthCallbackError(provider, oauthError, oauthDescription, requestedScopes))
      }
      else if (!code) {
        result = networkResult(provider, 'error', copy.missingCode)
      }
      else {
        const codeVerifier = typeof flow.data?.codeVerifier === 'string' ? flow.data.codeVerifier : undefined
        const testOnly = flow.data?.testOnly === true
        const exchanged = await exchange(code, { codeVerifier, testOnly, ...(requestedScopes && { requestedScopes }) }, owner)
        result = exchanged instanceof Response ? exchanged : networkResult(provider, testOnly ? 'tested' : 'connected')
      }
    }
  }
  catch (error) {
    result = networkResult(provider, 'error', publicMessage(connectionError(provider, error), copy.failed))
  }
  if (native) {
    if (nativeConsentId) finishNativeNetworkConsent(nativeConsentId, result)
    result = nativeNetworkConsentPage(nativeConsentId ? 200 : 400)
  }
  if (/^[a-f0-9]{64}$/.test(state)) result.headers.append('Set-Cookie', await clearOAuthFlowCookie(state, cookie))
  return result
}
