const fields = ['source', 'medium', 'campaign', 'content', 'term'] as const

export type UtmFields = Partial<Record<typeof fields[number], unknown>>

interface UtmErrors {
  addressLength: string
  completeAddress: string
  protocolAndCredentials: string
  fieldLength: string
  taggedLength: string
}

export function addUtmParameters(destination: unknown, values: UtmFields, errors: UtmErrors): string {
  const raw = typeof destination === 'string' ? destination.trim() : ''
  if (!raw || raw.length > 4096) throw new Error(errors.addressLength)
  let url: URL
  try { url = new URL(raw) }
  catch { throw new Error(errors.completeAddress) }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
    throw new Error(errors.protocolAndCredentials)

  for (const field of fields) {
    const input = values[field]
    if (input === undefined || input === null) continue
    if (typeof input !== 'string' || input.length > 120) throw new Error(errors.fieldLength)
    const value = input.trim()
    if (value) url.searchParams.set(`utm_${field}`, value)
  }

  if (url.href.length > 4096) throw new Error(errors.taggedLength)
  return url.href
}
