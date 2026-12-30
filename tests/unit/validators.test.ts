import { describe, expect, test } from 'bun:test'
import { db } from '@stacksjs/database'
import { validateActionPayload } from '@stacksjs/router/action-validation'
import { defineValidator, schema } from '@stacksjs/validation'
import { workspaceAnalyticsText, workspaceCleanupErrors, workspaceNetworkAppErrors, workspaceSetupErrors, workspaceText, workspaceTrackedLinkErrors } from '../../app/Support/Localization/workspace'

describe('Postline custom validators (app/Validators/*)', () => {
  test('PositiveId validates and transforms numbers and trimmed decimal strings', async () => {
    const numOk = await validateActionPayload({ id: 42 }, { id: 'PositiveId' })
    expect(numOk.valid).toBe(true)
    expect(numOk.validated.id).toBe(42)

    const strOk = await validateActionPayload({ id: ' 128 ' }, { id: 'positive-id' })
    expect(strOk.valid).toBe(true)
    expect(strOk.validated.id).toBe(128)

    for (const bad of [undefined, null, '', 0, -5, 1.5, '0', '-3', '12abc', '0x10', Number.NaN]) {
      const res = await validateActionPayload({ id: bad }, { id: 'PositiveId' })
      expect(res.valid).toBe(false)
      expect(res.errors.id?.length).toBeGreaterThan(0)
    }

    const customMsg = await validateActionPayload({}, { id: { validator: 'PositiveId', message: 'Blog post id is required.' } })
    expect(customMsg.valid).toBe(false)
    expect(customMsg.errors.id).toEqual(['Blog post id is required.'])
  })

  test('OptionalPositiveId skips omitted PATCH fields and validates supplied values', async () => {
    const omitted = await validateActionPayload({}, { identity_id: 'OptionalPositiveId' })
    expect(omitted.valid).toBe(true)
    expect('identity_id' in omitted.validated).toBe(false)

    const blank = await validateActionPayload({ identity_id: '   ' }, { identity_id: 'optional-positive-id' })
    expect(blank.valid).toBe(true)
    expect(blank.validated.identity_id).toBeUndefined()

    const supplied = await validateActionPayload({ identity_id: ' 9 ' }, { identity_id: 'OptionalPositiveId' })
    expect(supplied.valid).toBe(true)
    expect(supplied.validated.identity_id).toBe(9)

    const invalid = await validateActionPayload({ identity_id: '0' }, { identity_id: 'OptionalPositiveId' })
    expect(invalid.valid).toBe(false)
    expect(invalid.errors.identity_id?.length).toBeGreaterThan(0)
  })

  test('Uuid trims, lowercases, skips when optional/omitted, and supports allow-empty', async () => {
    const raw = '  550E8400-E29B-41D4-A716-446655440000  '
    const ok = await validateActionPayload({ uuid: raw }, { uuid: 'uuid' })
    expect(ok.valid).toBe(true)
    expect(ok.validated.uuid).toBe('550e8400-e29b-41d4-a716-446655440000')

    const omittedOptional = await validateActionPayload({}, { uuid: 'Uuid' })
    expect(omittedOptional.valid).toBe(true)
    expect('uuid' in omittedOptional.validated).toBe(false)

    const omittedRequired = await validateActionPayload({}, {
      uuid: { rule: schema.string().required(), validator: 'Uuid', message: 'Choose a feed first.' },
    })
    expect(omittedRequired.valid).toBe(false)
    expect(omittedRequired.errors.uuid).toEqual(['Choose a feed first.'])

    const bad = await validateActionPayload({ uuid: 'not-a-uuid' }, { uuid: 'Uuid' })
    expect(bad.valid).toBe(false)

    const allowEmpty = await validateActionPayload({ uuid: '   ' }, { uuid: 'Uuid:allow-empty' })
    expect(allowEmpty.valid).toBe(true)
    expect(allowEmpty.validated.uuid).toBe('')
  })

  test('NetworkAppProvider normalizes case and rejects unsupported providers', async () => {
    const ok = await validateActionPayload({ provider: ' Twitter ' }, { provider: 'network-app-provider' })
    expect(ok.valid).toBe(true)
    expect(ok.validated.provider).toBe('twitter')

    const unsupported = await validateActionPayload({ provider: 'bluesky' }, { provider: 'NetworkAppProvider' })
    expect(unsupported.valid).toBe(false)
    expect(unsupported.errors.provider).toEqual([workspaceNetworkAppErrors.unsupported])

    const missing = await validateActionPayload({}, { provider: 'NetworkAppProvider' })
    expect(missing.valid).toBe(false)
    expect(missing.errors.provider).toEqual([workspaceNetworkAppErrors.unsupported])
  })

  test('TimeZone trims valid zones, skips omitted PATCH fields, and rejects unknown zones', async () => {
    const ok = await validateActionPayload({ timezone: ' America/New_York ' }, { timezone: 'timezone' })
    expect(ok.valid).toBe(true)
    expect(ok.validated.timezone).toBe('America/New_York')

    const omitted = await validateActionPayload({}, { timezone: 'TimeZone' })
    expect(omitted.valid).toBe(true)
    expect('timezone' in omitted.validated).toBe(false)

    const invalid = await validateActionPayload({ timezone: 'Mars/Olympus_Mons' }, { timezone: 'TimeZone' })
    expect(invalid.valid).toBe(false)
    expect(invalid.errors.timezone?.[0]).toContain('Mars/Olympus_Mons')

    const allowEmpty = await validateActionPayload({ timezone: '' }, { timezone: 'TimeZone:allow-empty' })
    expect(allowEmpty.valid).toBe(true)
    expect(allowEmpty.validated.timezone).toBe('')
  })

  test('BooleanFlag normalizes form/JSON booleans, skips omitted PATCH fields, and enforces strict mode', async () => {
    expect((await validateActionPayload({}, { enabled: 'BooleanFlag' })).valid).toBe(true)
    expect((await validateActionPayload({ enabled: '1' }, { enabled: 'boolean-flag' })).validated.enabled).toBe(true)
    expect((await validateActionPayload({ enabled: 'on' }, { enabled: 'BooleanFlag' })).validated.enabled).toBe(true)
    expect((await validateActionPayload({ enabled: 'false' }, { enabled: 'BooleanFlag' })).validated.enabled).toBe(false)
    expect((await validateActionPayload({ enabled: '0' }, { enabled: 'BooleanFlag' })).validated.enabled).toBe(false)
    expect((await validateActionPayload({ enabled: '' }, { enabled: 'BooleanFlag' })).validated.enabled).toBeUndefined()

    const bad = await validateActionPayload({ enabled: 'maybe' }, { enabled: 'BooleanFlag' })
    expect(bad.valid).toBe(false)

    const strictFail = await validateActionPayload({ active: 'true' }, { active: 'BooleanFlag:strict' })
    expect(strictFail.valid).toBe(false)

    const strictPass = await validateActionPayload({ active: true }, { active: 'BooleanFlag:strict' })
    expect(strictPass.valid).toBe(true)
    expect(strictPass.validated.active).toBe(true)
  })

  test('IsoDate validates real calendar dates, rejects impossible dates, and skips omitted fields', async () => {
    const ok = await validateActionPayload({ date: ' 2026-12-25 ' }, { date: 'iso-date' })
    expect(ok.valid).toBe(true)
    expect(ok.validated.date).toBe('2026-12-25')

    const omitted = await validateActionPayload({}, { date: 'IsoDate' })
    expect(omitted.valid).toBe(true)

    const impossible = await validateActionPayload({ date: '2026-02-30' }, { date: 'IsoDate' })
    expect(impossible.valid).toBe(false)

    const allowEmpty = await validateActionPayload({ date: '' }, { date: 'IsoDate:allow-empty' })
    expect(allowEmpty.valid).toBe(true)
    expect(allowEmpty.validated.date).toBe('')
  })

  test('OwnerEmail and OwnerDisplayName normalize and validate first-user registration fields', async () => {
    const ok = await validateActionPayload(
      { email: '  Owner@Postline.Test ', name: '  Glenn   Torregosa  ' },
      { email: 'owner-email', name: 'owner-display-name' },
    )
    expect(ok.valid).toBe(true)
    expect(ok.validated.email).toBe('owner@postline.test')
    expect(ok.validated.name).toBe('Glenn Torregosa')

    const badEmail = await validateActionPayload({ email: 'not-an-email' }, { email: 'OwnerEmail' })
    expect(badEmail.valid).toBe(false)
    expect(badEmail.errors.email).toEqual([workspaceSetupErrors.email])

    const shortName = await validateActionPayload({ name: 'A' }, { name: 'OwnerDisplayName' })
    expect(shortName.valid).toBe(false)
    expect(shortName.errors.name).toEqual([workspaceSetupErrors.nameLength])

    const linkName = await validateActionPayload({ name: 'https://evil.example' }, { name: 'OwnerDisplayName' })
    expect(linkName.valid).toBe(false)
    expect(linkName.errors.name).toEqual([workspaceSetupErrors.displayNameLink])
  })

  test('AnalyticsDays and TrackedLinkCode validate and normalize domain formats', async () => {
    const omittedDays = await validateActionPayload({}, { days: 'AnalyticsDays' })
    expect(omittedDays.valid).toBe(true)
    expect('days' in omittedDays.validated).toBe(false)

    const validDays = await validateActionPayload({ days: '90' }, { days: 'analytics-days' })
    expect(validDays.valid).toBe(true)
    expect(validDays.validated.days).toBe(90)

    const badDays = await validateActionPayload({ days: '14' }, { days: 'AnalyticsDays' })
    expect(badDays.valid).toBe(false)
    expect(badDays.errors.days).toEqual([workspaceAnalyticsText.invalidRange])

    const goodCode = await validateActionPayload({ code: '  AbCdEfGh123456_-  ' }, { code: 'tracked-link-code' })
    expect(goodCode.valid).toBe(true)
    expect(goodCode.validated.code).toBe('AbCdEfGh123456_-')

    const badCode = await validateActionPayload({ code: 'short' }, { code: 'TrackedLinkCode' })
    expect(badCode.valid).toBe(false)
    expect(badCode.errors.code).toEqual([workspaceTrackedLinkErrors.chooseLink])
  })

  test('PurgeScope, CsvPositiveIds, PurgeProviders, and OptionalNonNegativeInt validate and transform cleanup and range inputs', async () => {
    expect((await validateActionPayload({}, { scope: 'PurgeScope' })).valid).toBe(true)
    expect((await validateActionPayload({ scope: '  ALL  ' }, { scope: 'purge-scope' })).validated.scope).toBe('all')
    expect((await validateActionPayload({ scope: '' }, { scope: 'PurgeScope' })).validated.scope).toBeUndefined()
    expect((await validateActionPayload({ scope: 'everything' }, { scope: 'PurgeScope' })).valid).toBe(false)

    expect((await validateActionPayload({}, { accounts: 'CsvPositiveIds' })).valid).toBe(true)
    expect((await validateActionPayload({ accounts: ' 3, 1, 3, 9 ' }, { accounts: 'csv-positive-ids' })).validated.accounts).toEqual([3, 1, 9])
    expect((await validateActionPayload({ accounts: [2, '5', 2] }, { accounts: 'CsvPositiveIds' })).validated.accounts).toEqual([2, 5])
    expect((await validateActionPayload({ accounts: '   ' }, { accounts: 'CsvPositiveIds' })).validated.accounts).toBeUndefined()
    expect((await validateActionPayload({ accounts: '1,abc' }, { accounts: 'CsvPositiveIds' })).valid).toBe(false)
    expect((await validateActionPayload({ accounts: '0,2' }, { accounts: 'CsvPositiveIds' })).valid).toBe(false)

    expect((await validateActionPayload({}, { providers: 'PurgeProviders' })).valid).toBe(true)
    expect((await validateActionPayload({ providers: ' Bluesky, instagram, bluesky ' }, { providers: 'purge-providers' })).validated.providers).toEqual(['bluesky', 'instagram'])
    const badProvider = await validateActionPayload({ providers: 'bluesky,myspace' }, { providers: 'PurgeProviders' })
    expect(badProvider.valid).toBe(false)
    expect(badProvider.errors.providers).toEqual([workspaceText('workspace.cleanupErrors.unknownNetworks', { providers: 'myspace' })])

    expect((await validateActionPayload({}, { weekday: 'OptionalNonNegativeInt:0,6' })).valid).toBe(true)
    expect((await validateActionPayload({ weekday: ' 0 ' }, { weekday: 'optional-non-negative-int:0,6' })).validated.weekday).toBe(0)
    expect((await validateActionPayload({ weekday: 6 }, { weekday: 'OptionalNonNegativeInt:0,6' })).validated.weekday).toBe(6)
    expect((await validateActionPayload({ weekday: '' }, { weekday: 'OptionalNonNegativeInt:0,6' })).validated.weekday).toBeUndefined()
    expect((await validateActionPayload({ weekday: 7 }, { weekday: 'OptionalNonNegativeInt:0,6' })).valid).toBe(false)
    expect((await validateActionPayload({ weekday: -1 }, { weekday: 'OptionalNonNegativeInt:0,6' })).valid).toBe(false)
    expect((await validateActionPayload({ weekday: 'abc' }, { weekday: 'OptionalNonNegativeInt:0,6' })).valid).toBe(false)

    const badOlder = await validateActionPayload({ older_than_days: '0' }, {
      older_than_days: { validator: 'OptionalPositiveId', message: workspaceCleanupErrors.ageLimit },
    })
    expect(badOlder.valid).toBe(false)
    expect(badOlder.errors.older_than_days).toEqual([workspaceCleanupErrors.ageLimit])
  })

  test('UniquePositiveIdList skips omitted PATCH fields, enforces uniqueness and max count, and rejects invalid elements', async () => {
    const omitted = await validateActionPayload({}, { ids: 'UniquePositiveIdList:3' })
    expect(omitted.valid).toBe(true)
    expect('ids' in omitted.validated).toBe(false)

    const valid = await validateActionPayload({ ids: [1, 2, 3] }, { ids: 'unique-positive-id-list:3' })
    expect(valid.valid).toBe(true)
    expect(valid.validated.ids).toEqual([1, 2, 3])

    for (const bad of [[], null, '1,2', [0], [-1], [1.5], ['1'], [1, 1], [1, 2, 3, 4]]) {
      const res = await validateActionPayload({ ids: bad }, { ids: 'UniquePositiveIdList:3' })
      expect(res.valid).toBe(false)
      expect(res.errors.ids?.length).toBeGreaterThan(0)
    }

    const customMsg = await validateActionPayload({ ids: [1, 1] }, {
      ids: { validator: 'UniquePositiveIdList:50', message: workspaceText('workspace.queueErrors.removalCount', { max: 50 }) },
    })
    expect(customMsg.valid).toBe(false)
    expect(customMsg.errors.ids).toEqual([workspaceText('workspace.queueErrors.removalCount', { max: 50 })])
  })

  test('built-in Exists and Unique check the database and propagate uncaught runtime errors instead of returning 422', async () => {
    const email = `validator-unique-${crypto.randomUUID().slice(0, 8)}@postline.test`
    const before = await validateActionPayload({ email }, { email: ['OwnerEmail', 'Unique:users,email'] })
    expect(before.valid).toBe(true)

    const inserted = await (db as any).insertInto('users').values({
      email,
      password: 'hashed-fixture-password',
      name: 'Validator Fixture',
    }).returning('id').executeTakeFirstOrThrow()

    try {
      const taken = await validateActionPayload({ email: `  ${email.toUpperCase()}  ` }, { email: ['OwnerEmail', 'Unique:users,email'] })
      expect(taken.valid).toBe(false)

      const existsOk = await validateActionPayload({ id: String(inserted.id) }, { id: ['PositiveId', 'Exists:users,id'] })
      expect(existsOk.valid).toBe(true)
      expect(existsOk.validated.id).toBe(Number(inserted.id))

      const existsMissing = await validateActionPayload({ id: 999_999_999 }, { id: ['PositiveId', 'Exists:users,id'] })
      expect(existsMissing.valid).toBe(false)
    }
    finally {
      await (db as any).deleteFrom('users').where('id', '=', inserted.id).execute()
    }

    // Uncaught runtime / database errors inside an async validator must propagate
    // (producing HTTP 500 at the router boundary), never silently become a 422.
    const exploding = defineValidator<string, true>({
      name: 'ExplodingDbCheck',
      async validate() {
        throw new Error('SQLITE_BUSY: database is locked')
      },
    })
    await expect(validateActionPayload({ field: 'value' }, { field: exploding })).rejects.toThrow('SQLITE_BUSY')
  })
})
