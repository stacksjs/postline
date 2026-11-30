import type { EngagementCounts } from '../../Support/Social/engagement-analytics'
import { release } from 'node:os'
import process from 'node:process'
import { db, sqliteWriteOptions } from '@stacksjs/database'
import { isDesktopAgent } from '../../Support/Auth/native'
import { UserFacingError } from '../../Support/Http/user-error'
import { workspaceXBrowserErrors, workspaceXBrowserSessionText } from '../../Support/Localization/workspace'
import { CHANNELS_PATH } from '../../Support/settings-paths'
import type { PublicAccount } from '../../Support/Social/accounts'
import { toPublicAccount } from '../../Support/Social/accounts'
import { engagementCounts } from '../../Support/Social/engagement-analytics'
import { alerts } from '../AlertService'
import { saveTargetEngagement } from './save-target-engagement'
import { ensureAccount, now, uuid } from './support'

export type ComposerHealth = 'ready' | 'layout' | 'unavailable' | 'attention'
const COMPOSER_CHECK_INTERVAL = 86_400_000
const PROFILE_PATTERN = /^postline-x-[A-Za-z0-9-]{4,80}$/
const HANDLE_PATTERN = /^[A-Za-z0-9_]{1,15}$/

const database = db as any

interface AccountBrowserColumns {
  id: number
  uuid: string
  twitter_browser_handle: string | null
  twitter_browser_needs_check: boolean | number | null
  twitter_browser_needs_layout_check: boolean | number | null
  twitter_browser_listening_attention: boolean | number | null
  twitter_browser_listening_attempted_at: string | null
  twitter_browser_composer_attempted_at: string | null
  twitter_browser_composer_claim: string | null
  twitter_browser_composer_status: ComposerHealth | null
}

interface SessionRow {
  id: number
  uuid: string
  account_id: number
  profile: string
  handle: string | null
  needs_check: boolean | number | null
  needs_layout_check: boolean | number | null
  listening_attention: boolean | number | null
  listening_attempted_at: string | null
  composer_attempted_at: string | null
  composer_claim: string | null
  composer_status: ComposerHealth | null
}

export interface TwitterBrowserSessionSnapshot {
  profile: string
  handle: string | null
  needsCheck: boolean
  needsLayoutCheck: boolean
  listeningNeedsAttention: boolean
  composerHealth: ComposerHealth | null
  isPrimary?: boolean
}

export interface TwitterBrowserSessionsPayload extends TwitterBrowserSessionSnapshot {
  sessions: TwitterBrowserSessionSnapshot[]
}

function composerCheckCutoff(): string {
  return new Date(Date.now() - COMPOSER_CHECK_INTERVAL).toISOString().slice(0, 19).replace('T', ' ')
}

function primaryProfileFor(accountUuid: string): string {
  return `postline-x-${accountUuid}`
}

function snapshotOf(row: SessionRow, primaryProfile: string): TwitterBrowserSessionSnapshot {
  const health = row.composer_status === 'ready'
    && (row.composer_claim || !row.composer_attempted_at || row.composer_attempted_at <= composerCheckCutoff())
    ? null
    : row.composer_status ?? null

  return {
    profile: row.profile,
    handle: row.handle ?? null,
    needsCheck: Boolean(row.needs_check),
    needsLayoutCheck: Boolean(row.needs_layout_check),
    listeningNeedsAttention: Boolean(row.listening_attention),
    composerHealth: health,
    isPrimary: row.profile === primaryProfile,
  }
}

function readAccountRow(tx: typeof database, accountId: number): AccountBrowserColumns {
  return tx.selectFrom('accounts')
    .select([
      'id',
      'uuid',
      'twitter_browser_handle',
      'twitter_browser_needs_check',
      'twitter_browser_needs_layout_check',
      'twitter_browser_listening_attention',
      'twitter_browser_listening_attempted_at',
      'twitter_browser_composer_attempted_at',
      'twitter_browser_composer_claim',
      'twitter_browser_composer_status',
    ])
    .where('id', '=', accountId)
    .executeTakeFirstOrThrow() as AccountBrowserColumns
}

/**
 * Guarantee the primary session row exists and stays reconciled with legacy
 * `accounts.twitter_browser_*` columns (which older installs and direct DB
 * fixtures can still populate).
 */
function ensurePrimarySessionRow(tx: typeof database, accountId: number): { account: AccountBrowserColumns, primary: SessionRow } {
  const account = readAccountRow(tx, accountId)
  const profile = primaryProfileFor(account.uuid)
  const existing = tx.selectFrom('twitter_browser_sessions')
    .selectAll()
    .where('account_id', '=', accountId)
    .where('profile', '=', profile)
    .executeTakeFirst() as SessionRow | undefined

  if (!existing) {
    const at = now()
    tx.insertInto('twitter_browser_sessions').values({
      uuid: uuid(),
      account_id: accountId,
      profile,
      handle: account.twitter_browser_handle ?? null,
      needs_check: Boolean(account.twitter_browser_needs_check),
      needs_layout_check: Boolean(account.twitter_browser_needs_layout_check),
      listening_attention: Boolean(account.twitter_browser_listening_attention),
      listening_attempted_at: account.twitter_browser_listening_attempted_at ?? null,
      composer_attempted_at: account.twitter_browser_composer_attempted_at ?? null,
      composer_claim: account.twitter_browser_composer_claim ?? null,
      composer_status: account.twitter_browser_composer_status ?? null,
      created_at: at,
      updated_at: at,
    }).execute()
    const created = tx.selectFrom('twitter_browser_sessions').selectAll()
      .where('account_id', '=', accountId).where('profile', '=', profile)
      .executeTakeFirstOrThrow() as SessionRow
    return { account, primary: created }
  }

  // If legacy columns on `accounts` were updated directly (e.g. migration or
  // test fixture resetting the primary account), reconcile into the primary row.
  const accountHandle = account.twitter_browser_handle ?? null
  const rowHandle = existing.handle ?? null
  const accountNeedsCheck = Boolean(account.twitter_browser_needs_check)
  const accountNeedsLayout = Boolean(account.twitter_browser_needs_layout_check)
  const accountListeningAttempted = account.twitter_browser_listening_attempted_at ?? null
  if (
    accountHandle !== rowHandle
    || accountNeedsCheck !== Boolean(existing.needs_check)
    || accountNeedsLayout !== Boolean(existing.needs_layout_check)
    || accountListeningAttempted !== (existing.listening_attempted_at ?? null)
  ) {
    tx.updateTable('twitter_browser_sessions').set({
      handle: accountHandle,
      needs_check: accountNeedsCheck,
      needs_layout_check: accountNeedsLayout,
      listening_attention: Boolean(account.twitter_browser_listening_attention),
      listening_attempted_at: accountListeningAttempted,
      composer_attempted_at: account.twitter_browser_composer_attempted_at ?? null,
      composer_claim: account.twitter_browser_composer_claim ?? null,
      composer_status: account.twitter_browser_composer_status ?? null,
      updated_at: now(),
    }).where('id', '=', existing.id).execute()
    const synced = tx.selectFrom('twitter_browser_sessions').selectAll()
      .where('id', '=', existing.id).executeTakeFirstOrThrow() as SessionRow
    return { account, primary: synced }
  }

  return { account, primary: existing }
}

function mirrorToAccount(tx: typeof database, accountId: number, row: Partial<SessionRow>, at: string): void {
  const patch: Record<string, unknown> = { updated_at: at }
  if ('handle' in row) patch.twitter_browser_handle = row.handle ?? null
  if ('needs_check' in row) patch.twitter_browser_needs_check = Boolean(row.needs_check)
  if ('needs_layout_check' in row) patch.twitter_browser_needs_layout_check = Boolean(row.needs_layout_check)
  if ('listening_attention' in row) patch.twitter_browser_listening_attention = Boolean(row.listening_attention)
  if ('listening_attempted_at' in row) patch.twitter_browser_listening_attempted_at = row.listening_attempted_at ?? null
  if ('composer_attempted_at' in row) patch.twitter_browser_composer_attempted_at = row.composer_attempted_at ?? null
  if ('composer_claim' in row) patch.twitter_browser_composer_claim = row.composer_claim ?? null
  if ('composer_status' in row) patch.twitter_browser_composer_status = row.composer_status ?? null
  tx.updateTable('accounts').set(patch).where('id', '=', accountId).execute()
}

function loadAllSessions(tx: typeof database, accountId: number): { account: AccountBrowserColumns, primaryProfile: string, rows: SessionRow[] } {
  const { account } = ensurePrimarySessionRow(tx, accountId)
  const primaryProfile = primaryProfileFor(account.uuid)
  const rows = tx.selectFrom('twitter_browser_sessions')
    .selectAll()
    .where('account_id', '=', accountId)
    .orderBy('id', 'asc')
    .execute() as SessionRow[]
  // Always put primary first so index 0 is deterministic.
  rows.sort((a, b) => Number(b.profile === primaryProfile) - Number(a.profile === primaryProfile) || a.id - b.id)
  return { account, primaryProfile, rows }
}

export function isValidTwitterBrowserProfile(value: unknown): value is string {
  return typeof value === 'string' && PROFILE_PATTERN.test(value)
}

export async function listTwitterBrowserSessions(): Promise<TwitterBrowserSessionSnapshot[]> {
  const accountId = await ensureAccount()
  return await database.transaction((tx: typeof database) => {
    const { primaryProfile, rows } = loadAllSessions(tx, accountId)
    return rows.map(row => snapshotOf(row, primaryProfile))
  }, sqliteWriteOptions())
}

export async function twitterBrowserSession(profileOrHandle?: string): Promise<TwitterBrowserSessionsPayload> {
  const accountId = await ensureAccount()
  return await database.transaction((tx: typeof database) => {
    const { primaryProfile, rows } = loadAllSessions(tx, accountId)
    const snapshots = rows.map(row => snapshotOf(row, primaryProfile))
    const target = profileOrHandle
      ? snapshots.find(s => s.profile === profileOrHandle || s.handle?.toLowerCase() === profileOrHandle.toLowerCase())
      : snapshots[0]
    const selected = target ?? snapshots[0]!
    return { ...selected, sessions: snapshots }
  }, sqliteWriteOptions())
}

export async function resolveTwitterBrowserSessionByHandle(handle: string): Promise<TwitterBrowserSessionSnapshot | null> {
  const normalized = String(handle || '').trim().replace(/^@/, '').toLowerCase()
  if (!normalized) return null
  const sessions = await listTwitterBrowserSessions()
  return sessions.find(session => session.handle?.toLowerCase() === normalized) ?? null
}

/**
 * Allocate an additional isolated WebKit profile slot so the owner can sign in
 * to another X handle without overwriting or signing out existing accounts.
 */
export async function createTwitterBrowserSession(): Promise<TwitterBrowserSessionsPayload> {
  const accountId = await ensureAccount()
  return await database.transaction((tx: typeof database) => {
    const { primaryProfile, rows } = loadAllSessions(tx, accountId)
    // Reuse an existing unsigned-in slot rather than littering blank profiles.
    const empty = rows.find(row => !row.handle)
    let createdProfile = empty?.profile
    if (!createdProfile) {
      const id = uuid()
      createdProfile = `postline-x-${id}`
      const at = now()
      tx.insertInto('twitter_browser_sessions').values({
        uuid: id,
        account_id: accountId,
        profile: createdProfile,
        handle: null,
        needs_check: false,
        needs_layout_check: false,
        listening_attention: false,
        created_at: at,
        updated_at: at,
      }).execute()
    }
    const refreshed = loadAllSessions(tx, accountId)
    const snapshots = refreshed.rows.map(row => snapshotOf(row, primaryProfile))
    const selected = snapshots.find(s => s.profile === createdProfile) ?? snapshots[0]!
    return { ...selected, sessions: snapshots }
  }, sqliteWriteOptions())
}

/**
 * Remove a browser session slot (clearing the primary slot or deleting an extra
 * slot) and revoke its browser identity if no other session holds that handle.
 */
export async function removeTwitterBrowserSession(profile: string): Promise<TwitterBrowserSessionsPayload> {
  if (!isValidTwitterBrowserProfile(profile))
    throw new UserFacingError(workspaceXBrowserErrors.invalidHandle)

  const accountId = await ensureAccount()
  const at = now()
  return await database.transaction((tx: typeof database) => {
    const { primaryProfile, rows } = loadAllSessions(tx, accountId)
    const target = rows.find(row => row.profile === profile)
    if (target) {
      const oldHandle = target.handle?.toLowerCase() ?? null
      if (target.profile === primaryProfile) {
        const cleared = {
          handle: null,
          needs_check: false,
          needs_layout_check: false,
          listening_attention: false,
          listening_attempted_at: null,
          composer_attempted_at: null,
          composer_claim: null,
          composer_status: null,
          updated_at: at,
        }
        tx.updateTable('twitter_browser_sessions').set(cleared).where('id', '=', target.id).execute()
        mirrorToAccount(tx, accountId, cleared, at)
      }
      else {
        tx.deleteFrom('twitter_browser_sessions').where('id', '=', target.id).execute()
      }

      if (oldHandle) {
        const stillUsed = rows.some(other => other.id !== target.id && other.handle?.toLowerCase() === oldHandle)
        if (!stillUsed) {
          tx.updateTable('social_identities')
            .set({ auth_status: 'revoked', is_default: false, updated_at: at })
            .where('account_id', '=', accountId)
            .where('provider', '=', 'twitter')
            .where('auth_transport', '=', 'browser')
            .where('handle', '=', oldHandle)
            .execute()
        }
      }
    }

    const refreshed = loadAllSessions(tx, accountId)
    const snapshots = refreshed.rows.map(row => snapshotOf(row, primaryProfile))
    return { ...snapshots[0]!, sessions: snapshots }
  }, sqliteWriteOptions())
}

export async function localTwitterProfilesForErasure(): Promise<string[]> {
  // Named WKWebsiteDataStore profiles were introduced with macOS 14 (Darwin 23).
  if (!supportsLocalTwitterBrowser()) return []
  const sessions = await listTwitterBrowserSessions()
  return [...new Set(sessions.map(session => session.profile))]
}

export async function localTwitterProfileForErasure(): Promise<string | null> {
  const profiles = await localTwitterProfilesForErasure()
  return profiles[0] ?? null
}

export function supportsLocalTwitterBrowser(): boolean {
  return isDesktopAgent() && process.platform === 'darwin' && Number(release().split('.')[0]) >= 23
}

export async function twitterBrowserPublishingAccounts(): Promise<PublicAccount[]> {
  if (!supportsLocalTwitterBrowser()) return []
  const accountId = await ensureAccount()
  const sessions = await listTwitterBrowserSessions()
  const activeHandles = new Set(sessions.map(s => s.handle?.toLowerCase()).filter((h): h is string => Boolean(h)))
  if (!activeHandles.size) return []

  const rows = await database.selectFrom('social_identities')
    .select(['id', 'provider', 'handle', 'auth_status', 'display_name', 'is_default'])
    .where('account_id', '=', accountId)
    .where('provider', '=', 'twitter')
    .where('auth_transport', '=', 'browser')
    .where('auth_status', '=', 'connected')
    .orderBy('id', 'asc')
    .execute() as Array<{ id: number, provider: string, handle: string, auth_status: 'connected', display_name?: string | null, is_default?: boolean | number | null }>

  return rows
    .filter(row => activeHandles.has(row.handle.toLowerCase()))
    .map(row => ({
      ...toPublicAccount({ ...row, id: Number(row.id) }, { isDefault: Boolean(row.is_default), canPublish: true }),
      authStatus: 'connected' as const,
      connected: true,
      canPublish: true,
      transport: 'browser' as const,
    }))
}

export async function rememberTwitterBrowserHandle(
  handle: unknown,
  { checkedLayout = false, profile }: { checkedLayout?: boolean, profile?: string } = {},
): Promise<void> {
  if (handle !== null && (typeof handle !== 'string' || !HANDLE_PATTERN.test(handle)))
    throw new UserFacingError(workspaceXBrowserErrors.invalidHandle)
  if (profile !== undefined && !isValidTwitterBrowserProfile(profile))
    throw new UserFacingError(workspaceXBrowserErrors.invalidHandle)

  const accountId = await ensureAccount()
  const at = now()
  await database.transaction((tx: typeof database) => {
    const { primaryProfile, rows } = loadAllSessions(tx, accountId)
    const targetProfile = profile ?? primaryProfile
    let target = rows.find(row => row.profile === targetProfile)
    if (!target) {
      tx.insertInto('twitter_browser_sessions').values({
        uuid: uuid(),
        account_id: accountId,
        profile: targetProfile,
        handle: null,
        needs_check: false,
        needs_layout_check: false,
        listening_attention: false,
        created_at: at,
        updated_at: at,
      }).execute()
      target = tx.selectFrom('twitter_browser_sessions').selectAll()
        .where('account_id', '=', accountId).where('profile', '=', targetProfile)
        .executeTakeFirstOrThrow() as SessionRow
    }

    if (handle !== null && !checkedLayout && Boolean(target.needs_layout_check))
      throw new UserFacingError(workspaceXBrowserErrors.checkLayout)

    const previousHandle = target.handle?.toLowerCase() ?? null
    const nextHandle = handle?.toLowerCase() ?? null

    // If another profile previously claimed this exact same handle, clear the
    // stale handle there so one handle maps to one active WebKit profile.
    if (nextHandle) {
      for (const other of rows) {
        if (other.id === target.id || other.handle?.toLowerCase() !== nextHandle) continue
        const cleared = {
          handle: null,
          needs_check: false,
          needs_layout_check: false,
          listening_attention: false,
          composer_attempted_at: null,
          composer_claim: null,
          composer_status: null,
          updated_at: at,
        }
        tx.updateTable('twitter_browser_sessions').set(cleared).where('id', '=', other.id).execute()
        if (other.profile === primaryProfile) mirrorToAccount(tx, accountId, cleared, at)
      }
    }

    const updated = {
      handle,
      needs_check: false,
      needs_layout_check: false,
      listening_attention: false,
      composer_attempted_at: null,
      composer_claim: null,
      composer_status: null,
      updated_at: at,
    }
    tx.updateTable('twitter_browser_sessions').set(updated).where('id', '=', target.id).execute()
    if (target.profile === primaryProfile) mirrorToAccount(tx, accountId, updated, at)

    tx.updateTable('keyword_monitors').set({ twitter_browser_claim: null }).where('account_id', '=', accountId)
      .where('twitter_browser_claim', 'is not', null).execute()
    if (!supportsLocalTwitterBrowser()) return

    // Only expire the handle THAT THIS PROFILE previously held if it switched
    // away and no other active profile holds it. Never expire sibling accounts!
    if (previousHandle && previousHandle !== nextHandle) {
      const heldElsewhere = rows.some(other => other.id !== target!.id && other.handle?.toLowerCase() === previousHandle)
      if (!heldElsewhere) {
        tx.updateTable('social_identities').set({ auth_status: 'expired', updated_at: at })
          .where('account_id', '=', accountId).where('provider', '=', 'twitter').where('auth_transport', '=', 'browser')
          .where('handle', '=', previousHandle).where('auth_status', '=', 'connected')
          .execute()
      }
    }

    if (!nextHandle) return
    const existing = tx.selectFrom('social_identities').select('id')
      .where('account_id', '=', accountId).where('provider', '=', 'twitter').where('auth_transport', '=', 'browser')
      .where('handle', '=', nextHandle).executeTakeFirst()
    if (existing) {
      tx.updateTable('social_identities').set({ auth_status: 'connected', updated_at: at }).where('id', '=', existing.id).execute()
    }
    else {
      tx.insertInto('social_identities').values({
        uuid: uuid(), provider: 'twitter', handle: nextHandle, auth_transport: 'browser', auth_status: 'connected', is_default: false,
        account_id: accountId, created_at: at, updated_at: at,
      }).execute()
    }
  }, sqliteWriteOptions())
}

export async function pauseTwitterBrowserReads(
  reason: 'sign-in' | 'layout' | 'signed-out' | 'composer' | 'listening' = 'sign-in',
  expectedHandle?: string,
  profile?: string,
): Promise<void> {
  const layout = reason === 'layout'
  const accountId = await ensureAccount()
  const at = now()
  const raised = await database.transaction((tx: typeof database) => {
    const { account, primaryProfile, rows } = loadAllSessions(tx, accountId)
    const target = profile
      ? rows.find(row => row.profile === profile)
      : expectedHandle
        ? rows.find(row => row.handle?.toLowerCase() === expectedHandle.toLowerCase())
        : rows[0]
    if (!target) return null
    if (reason === 'signed-out' && !target.handle) return null
    if (layout ? Boolean(target.needs_layout_check) : Boolean(target.needs_check)) return null

    const patch: Partial<SessionRow> = {
      needs_check: true,
      ...(layout ? { needs_layout_check: true } : {}),
      ...(reason === 'composer' ? { composer_status: 'attention' } : {}),
      ...(reason === 'listening' ? { listening_attention: true } : {}),
    }
    tx.updateTable('twitter_browser_sessions').set({ ...patch, updated_at: at }).where('id', '=', target.id).execute()
    if (target.profile === primaryProfile) mirrorToAccount(tx, accountId, patch, at)
    return { accountUuid: account.uuid, profile: target.profile }
  }, sqliteWriteOptions())

  if (!raised) return
  await raiseBrowserAlert(raised.accountUuid, layout, raised.profile)
}

async function raiseBrowserAlert(accountUuid: string, layout: boolean, profile?: string): Promise<void> {
  const suffix = profile && profile !== primaryProfileFor(accountUuid) ? `:${profile}` : ''
  await alerts.raise({
    kind: 'account-expired',
    title: layout ? workspaceXBrowserSessionText.layoutTitle : workspaceXBrowserSessionText.attentionTitle,
    body: layout ? workspaceXBrowserSessionText.layout : workspaceXBrowserSessionText.attentionBody,
    link: CHANNELS_PATH,
    key: `x-browser-attention:${accountUuid}${suffix}:${now().slice(0, 10)}${layout ? ':layout' : ''}`,
  })
}

export async function claimTwitterBrowserComposerCheck(): Promise<{ token: string, profile: string, handle: string } | null> {
  const token = uuid()
  const accountId = await ensureAccount()
  const at = now()
  const cutoff = composerCheckCutoff()
  return await database.transaction((tx: typeof database) => {
    const { primaryProfile, rows } = loadAllSessions(tx, accountId)
    const due = rows.find(row =>
      row.handle
      && !row.needs_check
      && (!row.composer_attempted_at || row.composer_attempted_at <= cutoff),
    )
    if (!due?.handle) return null

    const patch = { composer_attempted_at: at, composer_claim: token }
    tx.updateTable('twitter_browser_sessions').set({ ...patch, updated_at: at }).where('id', '=', due.id).execute()
    if (due.profile === primaryProfile) mirrorToAccount(tx, accountId, patch, at)
    return { token, profile: due.profile, handle: due.handle }
  }, sqliteWriteOptions())
}

export async function finishTwitterBrowserComposerCheck(token: unknown, health: unknown): Promise<boolean> {
  if (typeof token !== 'string' || !/^[0-9a-f-]{36}$/.test(token)
    || (health !== 'ready' && health !== 'layout' && health !== 'unavailable' && health !== 'attention'))
    throw new UserFacingError(workspaceXBrowserErrors.invalidComposerCheck)

  const accountId = await ensureAccount()
  const at = now()
  const matched = await database.transaction((tx: typeof database) => {
    const { account, primaryProfile, rows } = loadAllSessions(tx, accountId)
    const target = rows.find(row => row.composer_claim === token)
    if (!target) return null
    const patch: Partial<SessionRow> = {
      composer_claim: null,
      composer_status: health,
      ...(health === 'attention' ? { needs_check: true } : {}),
    }
    tx.updateTable('twitter_browser_sessions').set({ ...patch, updated_at: at }).where('id', '=', target.id).execute()
    if (target.profile === primaryProfile) mirrorToAccount(tx, accountId, patch, at)
    return { accountUuid: account.uuid, profile: target.profile }
  }, sqliteWriteOptions())

  if (!matched) return false
  if (health === 'attention') await raiseBrowserAlert(matched.accountUuid, false, matched.profile)
  if (health === 'layout') await raiseComposerLayoutAlert(matched.accountUuid, matched.profile)
  return true
}

export async function recordTwitterBrowserComposerMismatch(handle: string, profile?: string): Promise<void> {
  const accountId = await ensureAccount()
  const at = now()
  const matched = await database.transaction((tx: typeof database) => {
    const { account, primaryProfile, rows } = loadAllSessions(tx, accountId)
    const target = profile
      ? rows.find(row => row.profile === profile)
      : rows.find(row => row.handle?.toLowerCase() === handle.toLowerCase())
    if (!target) return null
    const patch: Partial<SessionRow> = { composer_status: 'layout' }
    tx.updateTable('twitter_browser_sessions').set({ ...patch, updated_at: at }).where('id', '=', target.id).execute()
    if (target.profile === primaryProfile) mirrorToAccount(tx, accountId, patch, at)
    return { accountUuid: account.uuid, profile: target.profile }
  }, sqliteWriteOptions())
  if (matched) await raiseComposerLayoutAlert(matched.accountUuid, matched.profile)
}

async function raiseComposerLayoutAlert(accountUuid: string, profile?: string): Promise<void> {
  const suffix = profile && profile !== primaryProfileFor(accountUuid) ? `:${profile}` : ''
  await alerts.raise({
    kind: 'account-expired',
    title: workspaceXBrowserSessionText.composerLayoutTitle,
    body: workspaceXBrowserSessionText.composerLayout,
    link: CHANNELS_PATH,
    key: `x-browser-composer:${accountUuid}${suffix}:${now().slice(0, 10)}`,
  })
}

export async function requireTwitterBrowserHandle(handle: unknown, profile?: string): Promise<string> {
  if (typeof handle !== 'string' || !handle.trim())
    throw new UserFacingError(workspaceXBrowserErrors.checkSignIn)
  const sessions = await listTwitterBrowserSessions()
  const session = profile
    ? sessions.find(item => item.profile === profile)
    : sessions.find(item => item.handle?.toLowerCase() === handle.toLowerCase())
  if (!session) throw new UserFacingError(workspaceXBrowserErrors.checkSignIn)
  if (session.needsLayoutCheck) throw new UserFacingError(workspaceXBrowserErrors.checkLayout)
  if (session.needsCheck || !session.handle || handle.toLowerCase() !== session.handle.toLowerCase())
    throw new UserFacingError(workspaceXBrowserErrors.checkSignIn)
  return session.handle
}

export async function saveTwitterBrowserMetrics(handle: unknown, reports: unknown, profile?: string): Promise<number> {
  const confirmedHandle = await requireTwitterBrowserHandle(handle, profile)
  if (!Array.isArray(reports) || reports.length > 100)
    throw new UserFacingError(workspaceXBrowserErrors.invalidMetrics)

  const measurements = new Map<string, EngagementCounts>()
  for (const report of reports) {
    if (typeof report?.id !== 'string' || !/^[0-9]{1,19}$/.test(report.id)) continue
    const counts = engagementCounts(report.counts)
    if (Object.keys(counts).length) measurements.set(report.id, counts)
  }
  if (!measurements.size) return 0

  const targets = await db.selectFrom('post_targets')
    .innerJoin('social_identities', 'social_identities.id', '=', 'post_targets.social_identity_id')
    .select(['post_targets.id', 'post_targets.remote_uri', 'post_targets.social_identity_id', 'social_identities.handle'])
    .where('post_targets.provider', '=', 'twitter')
    .where('post_targets.status', '=', 'published')
    .where('post_targets.remote_uri', 'in', [...measurements.keys()])
    .execute()

  const syncedAt = now()
  let synced = 0
  for (const target of targets) {
    if (typeof target.handle !== 'string' || target.handle.toLowerCase() !== confirmedHandle.toLowerCase()
      || typeof target.remote_uri !== 'string' || typeof target.social_identity_id !== 'number') continue
    const counts = measurements.get(target.remote_uri)
    if (counts && await saveTargetEngagement({ id: Number(target.id), identityId: target.social_identity_id, uri: target.remote_uri }, counts, syncedAt))
      synced++
  }
  return synced
}
