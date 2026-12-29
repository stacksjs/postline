/**
 * Tell the owner when something needs them.
 *
 * A failed post or a refused sign-in used to be visible only to someone
 * looking at the right page. Each is now kept as an alert the app shows until
 * it is read (and the Mac app raises as a notification), emailed to the owner
 * when mail is set up, and sent to a webhook when one is configured
 * (`POSTLINE_ALERT_WEBHOOK_URL`), so it reaches the owner with the app closed.
 *
 * Raising an alert must never break what raised it: a webhook that is down
 * cannot be allowed to fail a publish.
 */
import process from 'node:process'
import { config } from '@stacksjs/config'
import { db } from '@stacksjs/database'
import { mail, template } from '@stacksjs/email'
import { log } from '@stacksjs/logging'
import { safeFetch, UnsafeUrlError } from '../Support/Http/safe-fetch'
import { workspaceLocale, workspaceText } from '../Support/Localization/workspace'
import { publicationFailureText } from '../Support/Social/publication-failure'

const database = db as any

export type AlertKind = 'post-failed' | 'post-missed' | 'account-expired' | 'keyword-match'

export interface AlertInput {
  kind: AlertKind
  title: string
  body?: string
  /** A path in the app where it can be dealt with. */
  link?: string
  /** One alert per key, however often the same thing is noticed. */
  key: string
}

export interface AlertView {
  id: number
  kind: AlertKind
  title: string
  body: string | null
  link: string | null
  at: string | null
  read: boolean
}

type Send = (url: string, payload: Record<string, unknown>) => Promise<void>
type Mailer = (alert: AlertInput) => Promise<void>

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1F || code === 0x7F) return true
  }
  return false
}

export function normalizeAlertWebhookUrl(raw: unknown): string {
  const value = String(raw || '').trim()
  if (!value || hasControlChars(value)) return ''
  const parsed = URL.parse(value)
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password)
    return ''
  return parsed.href
}

export function safeAlertLink(raw: unknown): string | null {
  const value = String(raw || '').trim()
  if (!value || value.length > 500 || hasControlChars(value)) return null
  if (!value.startsWith('/') || value.startsWith('//')) return null
  return value
}

function alertWebhookUrl(): string {
  return normalizeAlertWebhookUrl(process.env.POSTLINE_ALERT_WEBHOOK_URL)
}

/** Whether mail actually leaves: the `log` and `capture` mailers only pretend to send. */
export function mailIsSetUp(driver: unknown = config.email?.default): boolean {
  const name = String(driver || 'log')
  return name !== 'log' && name !== 'capture'
}

export function alertDeliverySettings(): { email: boolean, webhook: boolean } {
  return { email: alertEmailEnabled(), webhook: Boolean(alertWebhookUrl()) }
}

function alertEmailEnabled(): boolean {
  return mailIsSetUp() && String(process.env.POSTLINE_ALERT_EMAIL || '').trim().toLowerCase() !== 'off'
}

/** The app's address with a scheme, for the link in an alert email. */
function appUrl(): string {
  const raw = String(config.app?.url || '').trim().replace(/\/+$/, '')
  return !raw ? '' : /^https?:\/\//.test(raw) ? raw : `https://${raw}`
}

export async function renderAlertEmail(alert: Pick<AlertInput, 'title' | 'body' | 'link'>, appName: string) {
  const baseUrl = appUrl()
  const path = safeAlertLink(alert.link)
  const link = path && baseUrl ? `${baseUrl}${path}` : baseUrl
  const title = alert.title || workspaceText('workspace.alerts.emailTitle')
  return template('alert', {
    variables: {
      title,
      body: alert.body || '',
      link,
      appName,
      appUrl: baseUrl,
      year: new Date().getFullYear(),
      language: workspaceLocale,
      openLabel: workspaceText('workspace.alerts.emailAction', { app: appName }),
      ownerNotice: workspaceText('workspace.alerts.emailNotice', { app: appName }),
    },
    subject: title,
  })
}

/**
 * Email the alert to the workspace owner. Silent when mail is not set up, so
 * an install without a mailer behaves as before; `POSTLINE_ALERT_EMAIL=off`
 * stops it where mail is set up for other reasons.
 */
const emailOwner: Mailer = async (alert) => {
  if (!alertEmailEnabled()) return
  const owner = await database.selectFrom('users').select(['email']).orderBy('id', 'asc').executeTakeFirst()
  if (!owner?.email) return
  const appName = String(config.app?.name || 'Postline')
  const { html, text } = await renderAlertEmail(alert, appName)
  await mail.sendOrFail({
    to: [String(owner.email)],
    from: { name: config.email?.from?.name || appName, address: String(config.email?.from?.address || '') },
    subject: `${appName}: ${alert.title}`,
    html,
    text,
  })
}

function stamp(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ')
}

/** POST the alert as JSON. `text` is there so Slack and Discord-style hooks show it as it is. */
const postJson: Send = async (url, payload) => {
  const response = await safeFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'error',
    timeoutMs: 5_000,
    maxBytes: 0,
  })
  if (response.status < 200 || response.status >= 300) throw new Error(`the webhook answered ${response.status}`)
}

export class AlertService {
  constructor(
    private readonly send: Send = postJson,
    private readonly webhookUrl: () => string = alertWebhookUrl,
    private readonly email: Mailer = emailOwner,
  ) {}

  /** Record an alert once and pass it on. Returns false when it was already raised. */
  async raise(input: AlertInput): Promise<boolean> {
    const link = safeAlertLink(input.link)
    const normalizedInput: AlertInput = { ...input, link: link ?? undefined }
    try {
      const existing = await database.selectFrom('alerts').select(['id']).where('dedupe_key', '=', input.key).executeTakeFirst()
      if (existing) return false

      const at = stamp()
      await database.insertInto('alerts').values({
        kind: input.kind,
        title: input.title.slice(0, 200),
        body: input.body ? input.body.slice(0, 1000) : null,
        link,
        dedupe_key: input.key.slice(0, 190),
        created_at: at,
        updated_at: at,
      }).execute()
    }
    catch (error) {
      // Two processes noticing the same thing together: the unique key lets
      // one in, and the other has nothing left to do.
      if (/unique/i.test(String(error))) return false
      log.warn(`[postline] could not record an alert (${input.title}): ${error instanceof Error ? error.message : String(error)}`)
      return false
    }

    try {
      await this.email(normalizedInput)
    }
    catch (error) {
      log.warn(`[postline] the alert email for "${input.title}" was not sent: ${error instanceof Error ? error.message : String(error)}`)
    }

    const url = this.webhookUrl()
    if (url) {
      try {
        await this.send(url, { text: input.body ? `${input.title}\n${input.body}` : input.title, kind: input.kind, title: input.title, body: input.body ?? null, link })
      }
      catch (error) {
        // Transport errors can include the webhook URL and secret path. Keep them out of logs.
        const detail = error instanceof UnsafeUrlError || (error instanceof Error && /^the webhook answered \d+$/.test(error.message))
          ? error.message
          : 'delivery transport failed'
        log.warn(`[postline] the alert webhook did not take "${input.title}": ${detail}`)
      }
    }
    return true
  }

  async list(options: { limit?: number } = {}): Promise<{ alerts: AlertView[], unread: number }> {
    const limit = Math.min(100, Math.max(1, Math.floor(Number(options.limit) || 30)))
    const rows = await database.selectFrom('alerts').selectAll().orderBy('id', 'desc').limit(limit).execute()
    const unreadRows = await database.selectFrom('alerts').select(['id']).where('read_at', 'is', null).execute()
    return {
      unread: unreadRows.length,
      alerts: rows.map((row: any): AlertView => ({
        id: Number(row.id),
        kind: row.kind,
        title: String(row.title),
        body: row.kind === 'post-failed' ? publicationFailureText(row.body) : row.body || null,
        link: safeAlertLink(row.link),
        at: row.created_at ? `${String(row.created_at).replace(' ', 'T')}Z` : null,
        read: Boolean(row.read_at),
      })),
    }
  }

  /** Mark one alert read, or all of them when no id is given. */
  async markRead(id?: number | null): Promise<void> {
    let query = database.updateTable('alerts').set({ read_at: stamp(), updated_at: stamp() }).where('read_at', 'is', null)
    if (id) query = query.where('id', '=', id)
    await query.execute()
  }
}

export const alerts = new AlertService()
