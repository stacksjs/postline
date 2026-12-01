#!/usr/bin/env bun
import process from 'node:process'
import { parseArgs } from 'node:util'
import en from '../locales/automation/en.json'
import es from '../locales/automation/es.json'

const locale = process.env.POSTLINE_WORKSPACE_LOCALE === 'es' ? 'es' : 'en'
const messages = { en, es: es satisfies typeof en }
const copy = messages[locale]

async function main() {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      key: { type: 'string' },
      provider: { type: 'string', multiple: true },
      text: { type: 'string' },
      title: { type: 'string' },
      at: { type: 'string' },
    },
  })
  if (values.help || !positionals.length) {
    console.log(copy.usage)
    return
  }
  if (positionals.length !== 1 || positionals[0] !== 'create')
    throw new Error(copy.command)
  if (!values.key || !/^[A-Za-z0-9._:-]{1,128}$/.test(values.key) || !values.provider?.length)
    throw new Error(copy.keyAndProvider)
  const token = process.env.POSTLINE_TOKEN?.trim()
  if (!token) throw new Error(copy.token)
  const url = URL.parse(process.env.POSTLINE_URL?.trim() || '')
  const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!url || url.username || url.password || url.pathname !== '/' || url.search || url.hash
    || (url.protocol !== 'https:' && !(local && url.protocol === 'http:')))
    throw new Error(copy.origin)
  if (values.text === undefined && process.stdin.isTTY)
    throw new Error(copy.text)
  const text = values.text ?? await Bun.stdin.text()

  const result = await fetch(new URL('/api/postline/v1/posts', url), {
    method: 'POST',
    headers: {
      'authorization': `Bearer ${token}`,
      'content-type': 'application/json',
      'idempotency-key': values.key,
    },
    body: JSON.stringify({ text, title: values.title, providers: values.provider, scheduledAt: values.at }),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  })
  const data = await result.json().catch(() => null) as { ok?: boolean, error?: unknown, message?: unknown, data?: object } | null
  if (!result.ok || !data?.ok || !data.data) {
    const message = typeof data?.message === 'string' ? data.message : data?.error
    throw new Error(typeof message === 'string' ? message : copy.httpError.replace('{status}', String(result.status)))
  }
  console.log(JSON.stringify(data.data))
}

try {
  await main()
}
catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
