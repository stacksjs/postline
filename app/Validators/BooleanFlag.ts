import { defineValidator } from '@stacksjs/validation'

const TRUTHY = new Set(['1', 'true', 'on', 'yes'])
const FALSY = new Set(['0', 'false', 'off', 'no'])

/**
 * Normalizes JSON booleans and HTML form checkbox values (`1`, `0`, `true`,
 * `false`, `on`, `off`, `yes`, `no`) to `boolean`. Optional by default so
 * omitted PATCH fields skip validation; pass `'BooleanFlag:strict'` to require
 * a native JSON boolean.
 */
export default defineValidator<boolean | undefined, false>({
  name: 'BooleanFlag',
  required: false,
  parameterized: true,
  transform(value, { args }) {
    const raw: unknown = value
    if (args.includes('strict'))
      return raw as boolean | undefined
    if (raw === undefined || raw === null) return undefined
    if (typeof raw === 'boolean') return raw
    if (raw === 1) return true
    if (raw === 0) return false
    if (typeof raw === 'string') {
      const normalized = raw.trim().toLowerCase()
      if (!normalized) return undefined
      if (TRUTHY.has(normalized)) return true
      if (FALSY.has(normalized)) return false
    }
    return raw as boolean | undefined
  },
  validate(value, { args }) {
    if (args.includes('strict'))
      return typeof value === 'boolean' ? true : 'A boolean value is required.'
    return value === undefined || typeof value === 'boolean'
      ? true
      : 'A boolean value is required.'
  },
})
