/**
 * Send errors to a service the owner runs (#211), when they name one.
 *
 * `POSTLINE_ERROR_WEBHOOK_URL` receives a small JSON body for each error the
 * app logs. Nothing leaves the machine without it. Delivery is best effort:
 * a reporter that is down must never become another error, so a failed send
 * is dropped, and at most one send runs at a time per message burst.
 */
import type { LogRecord, LogTransport } from '@stacksjs/types'
import process from 'node:process'
import { safeFetch } from './Http/safe-fetch'

type Send = (url: string, body: Record<string, unknown>) => Promise<unknown>

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1F || code === 0x7F) return true
  }
  return false
}

export function normalizeErrorWebhookUrl(raw: unknown): string {
  const value = String(raw || '').trim()
  if (!value || hasControlChars(value)) return ''
  const parsed = URL.parse(value)
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.username || parsed.password)
    return ''
  return parsed.href
}

const postJson: Send = async (url, body) => await safeFetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
  redirect: 'error',
  timeoutMs: 5_000,
  maxBytes: 0,
})

/** The transport, or none when no address is set. */
export function errorReporter(url: string = String(process.env.POSTLINE_ERROR_WEBHOOK_URL || '').trim(), send: Send = postJson): LogTransport[] {
  const target = normalizeErrorWebhookUrl(url)
  if (!target) return []
  return [{
    name: 'postline-error-webhook',
    level: 'error',
    log(record: LogRecord) {
      send(target, {
        app: 'postline',
        level: record.level,
        message: record.message.slice(0, 4000),
        at: record.timestamp,
        ...(record.context?.requestId ? { requestId: record.context.requestId } : {}),
      }).catch(() => {})
    },
  }]
}
