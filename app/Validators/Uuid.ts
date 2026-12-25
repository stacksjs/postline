import { defineValidator } from '@stacksjs/validation'

const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/**
 * Canonical lowercase UUID validator. Optional by default so omitted PATCH
 * fields skip validation; pair with `{ rule: schema.string().required(),
 * validator: 'Uuid' }` when required, or `'Uuid:allow-empty'` when an empty
 * string means "all items".
 */
export default defineValidator<string, false>({
  name: 'Uuid',
  required: false,
  parameterized: true,
  rule: s => s.string(),
  transform(value) {
    return typeof value === 'string' ? value.trim().toLowerCase() : String(value ?? '').trim().toLowerCase()
  },
  validate(value, { args }) {
    if (value === '' && args.includes('allow-empty')) return true
    return typeof value === 'string' && UUID_PATTERN.test(value)
      ? true
      : 'A valid UUID is required.'
  },
})
