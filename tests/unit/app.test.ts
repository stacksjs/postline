import { expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { inspectDefaultsProvenance } from '@stacksjs/path'

test('vendored Stacks defaults match the frozen install', () => {
  const defaults = inspectDefaultsProvenance(resolve(import.meta.dir, '../..'))
  expect(defaults).toMatchObject({ status: 'current' })
})
