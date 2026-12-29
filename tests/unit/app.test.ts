import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { inspectDefaultsProvenance } from '@stacksjs/path'

const root = resolve(import.meta.dir, '../..')

test('vendored Stacks defaults match the frozen install', () => {
  const defaults = inspectDefaultsProvenance(root)
  expect(defaults).toMatchObject({ status: 'current' })
})

test('workflow Pantry version pins satisfy buddy and bootstrap minimums', () => {
  const buddyVersion = readFileSync(join(root, 'buddy'), 'utf8').match(/PANTRY_VERSION="\$\{PANTRY_VERSION:-([0-9.]+)\}"/)?.[1]
  const bootstrapVersion = readFileSync(join(root, 'bootstrap'), 'utf8').match(/PANTRY_VERSION="\$\{PANTRY_VERSION:-([0-9.]+)\}"/)?.[1]
  expect(buddyVersion).toBeTruthy()
  expect(bootstrapVersion).toBe(buddyVersion)

  for (const workflow of ['.github/workflows/ci.yml', '.github/workflows/release.yml', '.github/workflows/deploy.yml']) {
    const text = readFileSync(join(root, workflow), 'utf8')
    const pins = [...text.matchAll(/uses:\s*pantry-pm\/pantry\/packages\/action@[^\n]+\n\s+with:\n\s+version:\s*([0-9.]+)/g)].map(m => m[1]!)
    expect(pins.length).toBeGreaterThan(0)
    for (const pin of pins)
      expect(Bun.semver.order(pin, buddyVersion!)).toBeGreaterThanOrEqual(0)
  }
})
