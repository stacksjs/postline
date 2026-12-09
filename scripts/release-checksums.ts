import { Buffer } from 'node:buffer'
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { basename, dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { describeArtifact, UPDATE_PRIVATE_PREFIX, UPDATE_PUBLIC_PREFIX, updatePublicKey } from '@stacksjs/desktop-build/update-signing'
import { RELEASE_UPDATE_PUBLIC_KEY } from '../config/desktop'

const [operation, ...inputs] = process.argv.slice(2)
if ((operation !== 'sign' && operation !== 'verify') || inputs.length === 0)
  throw new Error('Usage: bun scripts/release-checksums.ts <sign|verify> <release artifact> [more artifacts...]')

const artifacts = inputs.map(input => resolve(input))
const primary = artifacts[0]
if (!primary)
  throw new Error('Usage: bun scripts/release-checksums.ts <sign|verify> <release artifact> [more artifacts...]')

const directory = dirname(primary)
const seenNames = new Set<string>()
const entries: { artifact: string, filename: string, line: string }[] = []

for (const artifact of artifacts) {
  const filename = basename(artifact)
  if (/[\r\n\\]/.test(filename))
    throw new Error(`The release artifact name cannot be used in checksums.txt: ${filename}`)
  if (seenNames.has(filename))
    throw new Error(`Duplicate release artifact name in checksums.txt: ${filename}`)
  seenNames.add(filename)
  const { sha256 } = await describeArtifact(artifact)
  entries.push({ artifact, filename, line: `${sha256}  ${filename}` })
}

entries.sort((a, b) => a.filename.localeCompare(b.filename))

const checksumPath = join(directory, 'checksums.txt')
const signaturePath = join(directory, 'checksums.txt.sig')
const publicKey = createPublicKey({
  key: Buffer.from(RELEASE_UPDATE_PUBLIC_KEY.slice(UPDATE_PUBLIC_PREFIX.length), 'base64url'),
  format: 'der',
  type: 'spki',
})

if (operation === 'sign') {
  const encoded = process.env.DESKTOP_UPDATE_PRIVATE_KEY
    || await Bun.secrets.get({ service: 'postline-desktop-updates', name: 'main' })
  if (!encoded || updatePublicKey(encoded) !== RELEASE_UPDATE_PUBLIC_KEY)
    throw new Error('The release signing key does not match the published Postline verification key.')

  const privateKey = createPrivateKey({
    key: Buffer.from(encoded.slice(UPDATE_PRIVATE_PREFIX.length), 'base64url'),
    format: 'der',
    type: 'pkcs8',
  })
  const contents = Buffer.from(`${entries.map(entry => entry.line).join('\n')}\n`)
  await Bun.write(checksumPath, contents)
  await Bun.write(signaturePath, sign(null, contents, privateKey))
}

const contents = new Uint8Array(await Bun.file(checksumPath).arrayBuffer())
const signature = new Uint8Array(await Bun.file(signaturePath).arrayBuffer())
if (!verify(null, contents, publicKey, signature))
  throw new Error('Postline checksum signature verification failed.')

const signedLines = new Set(new TextDecoder().decode(contents).split('\n').filter(Boolean))
for (const entry of entries) {
  if (!signedLines.has(entry.line))
    throw new Error(`The release artifact does not match the signed checksum: ${entry.filename}`)
  console.log(`Verified the signed checksum for ${entry.filename}.`)
}
