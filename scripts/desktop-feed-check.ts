import process from 'node:process'
import { validateUpdateManifest, verifyUpdateManifestSignature } from '@stacksjs/desktop-build/updater'
import desktop from '../config/desktop'

const { feedUrl, publicKeys } = desktop.webview.updates
const [operation, path, version, revision] = process.argv.slice(2)

function verifyMacManifest(payload: unknown, expectedVersion?: string, expectedRevision?: string) {
  const manifest = validateUpdateManifest(payload)
  verifyUpdateManifestSignature(manifest, publicKeys)
  if (manifest.platform !== 'darwin' || manifest.architecture !== 'arm64')
    throw new Error('The desktop update manifest is for a different platform.')
  if (expectedVersion && manifest.version !== expectedVersion)
    throw new Error(`The desktop update manifest does not match version ${expectedVersion}.`)
  if (expectedRevision && manifest.sourceRevision !== expectedRevision)
    throw new Error('The desktop update manifest does not match the approved commit.')
  console.log(`Verified the signed desktop update manifest for ${manifest.version}.`)
}

if (operation === '--manifest') {
  if (!path || !version || !revision) throw new Error('Usage: bun scripts/desktop-feed-check.ts --manifest <file> <version> <commit>')
  verifyMacManifest(await Bun.file(path).json(), version, revision)
}
else {
  const response = await fetch(`${feedUrl}/darwin/arm64`, { signal: AbortSignal.timeout(15_000) })
  if (response.status === 404 && !operation) {
    const payload = await response.json()
    if (payload.error !== 'No update has been published for this platform.')
      throw new Error('The native desktop update route did not answer.')
    console.log('The native desktop update feed is live and has no stable release yet.')
  }
  else {
    if (!response.ok) throw new Error(`The desktop update feed returned HTTP ${response.status}.`)
    verifyMacManifest(await response.json(), operation, path)
  }
}
