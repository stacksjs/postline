import { Buffer } from 'node:buffer'
import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import process from 'node:process'
import {
  extractChangelogNotes,
  parseReleaseTag,
  planDeliveryResume,
  resumeGitHubReleaseDelivery,
  sha256Bytes,
} from '../../scripts/desktop-release-resume'

interface MockAsset {
  id: number
  name: string
  state: 'uploaded' | 'starter'
  size: number
  bytes: Uint8Array
  omitDigest?: boolean
}

interface MockRelease {
  id: number
  tag_name: string
  target_commitish: string
  name: string
  body: string
  prerelease: boolean
  assets: MockAsset[]
}

function createDisposableServers(initial: {
  pantryMetadata?: Record<string, unknown> | null
  githubRelease?: MockRelease | null
}) {
  let pantryMetadata = initial.pantryMetadata ?? null
  let githubRelease: MockRelease | null = initial.githubRelease
    ? { ...initial.githubRelease, assets: initial.githubRelease.assets.map(a => ({ ...a })) }
    : null
  let nextAssetId = 100
  const calls: string[] = []
  let baseUrl = ''

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request): Promise<Response> {
      const url = new URL(request.url)
      const path = url.pathname
      calls.push(`${request.method} ${path}${url.search}`)

      if (request.method === 'GET' && path === '/pantry/binaries/github.com/stacksjs/postline/metadata.json') {
        if (!pantryMetadata) return new Response('Not found', { status: 404 })
        return Response.json(pantryMetadata)
      }

      if (request.headers.get('authorization') !== 'Bearer test-gh-token')
        return new Response('Unauthorized', { status: 401 })

      const serializeAsset = (asset: MockAsset) => ({
        id: asset.id,
        name: asset.name,
        state: asset.state,
        size: asset.size,
        digest: asset.omitDigest ? null : `sha256:${sha256Bytes(asset.bytes)}`,
        url: `${baseUrl}/gh/repos/stacksjs/postline/releases/assets/${asset.id}`,
        browser_download_url: `${baseUrl}/gh/downloads/${asset.id}/${encodeURIComponent(asset.name)}`,
      })

      const serializeRelease = (release: MockRelease) => ({
        id: release.id,
        tag_name: release.tag_name,
        target_commitish: release.target_commitish,
        name: release.name,
        body: release.body,
        prerelease: release.prerelease,
        upload_url: `${baseUrl}/gh-uploads/repos/stacksjs/postline/releases/${release.id}/assets{?name,label}`,
        assets: release.assets.map(serializeAsset),
      })

      if (request.method === 'GET' && path.startsWith('/gh/repos/stacksjs/postline/releases/tags/')) {
        const requestedTag = decodeURIComponent(path.slice('/gh/repos/stacksjs/postline/releases/tags/'.length))
        if (!githubRelease || githubRelease.tag_name !== requestedTag)
          return new Response('Not found', { status: 404 })
        return Response.json(serializeRelease(githubRelease))
      }

      if (request.method === 'POST' && path === '/gh/repos/stacksjs/postline/releases') {
        const payload = await request.json() as {
          tag_name: string
          target_commitish: string
          name: string
          body: string
          prerelease: boolean
        }
        githubRelease = {
          id: 42,
          tag_name: payload.tag_name,
          target_commitish: payload.target_commitish,
          name: payload.name,
          body: payload.body,
          prerelease: payload.prerelease,
          assets: [],
        }
        return Response.json(serializeRelease(githubRelease), { status: 201 })
      }

      const assetMatch = /^\/gh\/repos\/stacksjs\/postline\/releases\/assets\/(\d+)$/.exec(path)
      if (assetMatch) {
        const id = Number(assetMatch[1])
        if (request.method === 'DELETE') {
          if (!githubRelease) return new Response('Not found', { status: 404 })
          githubRelease.assets = githubRelease.assets.filter(a => a.id !== id)
          return new Response(null, { status: 204 })
        }
        if (request.method === 'GET') {
          const asset = githubRelease?.assets.find(a => a.id === id)
          if (!asset) return new Response('Not found', { status: 404 })
          return new Response(Buffer.from(asset.bytes), {
            headers: { 'content-type': 'application/octet-stream' },
          })
        }
      }

      const uploadMatch = /^\/gh-uploads\/repos\/stacksjs\/postline\/releases\/(\d+)\/assets$/.exec(path)
      if (request.method === 'POST' && uploadMatch) {
        const id = Number(uploadMatch[1])
        if (!githubRelease || githubRelease.id !== id)
          return new Response('Not found', { status: 404 })
        const name = url.searchParams.get('name') ?? ''
        if (!name) return new Response('Missing name', { status: 422 })
        if (githubRelease.assets.some(a => a.name === name))
          return new Response('Duplicate asset', { status: 422 })
        const bytes = new Uint8Array(await request.arrayBuffer())
        const asset: MockAsset = {
          id: nextAssetId++,
          name,
          state: 'uploaded',
          size: bytes.byteLength,
          bytes,
        }
        githubRelease.assets.push(asset)
        return Response.json(serializeAsset(asset), { status: 201 })
      }

      return new Response(`Unhandled route ${request.method} ${path}`, { status: 404 })
    },
  })

  baseUrl = `http://127.0.0.1:${server.port}`
  return {
    pantryRegistryUrl: `${baseUrl}/pantry`,
    githubApiBaseUrl: `${baseUrl}/gh`,
    calls,
    getRelease: () => githubRelease,
    setPantryMetadata: (next: Record<string, unknown> | null) => {
      pantryMetadata = next
    },
    stop: () => server.stop(true),
  }
}

function makeFixtureFiles(dir: string, version = '0.4.0', revision = 'a'.repeat(40)) {
  const dmgDir = join(dir, 'dmg')
  const pantryDir = join(dir, 'pantry')
  mkdirSync(dmgDir, { recursive: true })
  mkdirSync(pantryDir, { recursive: true })

  const dmgPath = join(dmgDir, `Postline-${version}-macos-arm64.dmg`)
  const winPath = join(dmgDir, `Postline-${version}-windows-x64.zip`)
  const linuxPath = join(dmgDir, `Postline-${version}-linux-x64.tar.gz`)
  const checksumsPath = join(dmgDir, 'checksums.txt')
  const checksumSigPath = join(dmgDir, 'checksums.txt.sig')
  const manifestPath = join(dmgDir, 'release-manifest.json')
  const changelogPath = join(dir, 'CHANGELOG.md')

  const dmgBytes = Buffer.from(`notarized-dmg-${version}`)
  const winBytes = Buffer.from(`windows-zip-${version}`)
  const linuxBytes = Buffer.from(`linux-tar-${version}`)
  const checksumBytes = Buffer.from(`${sha256Bytes(dmgBytes)}  ${basename(dmgPath)}\n`)
  const sigBytes = Buffer.from('ed25519-signature-bytes')
  const manifestBytes = Buffer.from(JSON.stringify({ version, sourceRevision: revision }))
  const archiveBytes = Buffer.from(`pantry-tarball-${version}`)

  writeFileSync(dmgPath, dmgBytes)
  writeFileSync(winPath, winBytes)
  writeFileSync(linuxPath, linuxBytes)
  writeFileSync(checksumsPath, checksumBytes)
  writeFileSync(checksumSigPath, sigBytes)
  writeFileSync(manifestPath, manifestBytes)
  writeFileSync(changelogPath, `# Changelog\n\n## [${version}] - 2026-12-30\n\n- Resumable desktop release.\n\n## [0.3.3] - 2026-12-10\n\n- Older release.\n`)

  const archiveName = `Postline-${version}-darwin-arm64.tar.gz`
  const pantryArchivePath = join(pantryDir, archiveName)
  writeFileSync(pantryArchivePath, archiveBytes)

  const archiveSha256 = sha256Bytes(archiveBytes)
  const receipt = {
    schemaVersion: 1,
    registryUrl: 'https://registry.pantry.dev',
    domain: 'github.com/stacksjs/postline',
    version,
    platforms: ['darwin-arm64'],
    sourceArtifact: {
      filename: basename(dmgPath),
      size: dmgBytes.byteLength,
      sha256: sha256Bytes(dmgBytes),
    },
    sourceRevision: revision,
    archive: archiveName,
    publication: {
      success: true,
      domain: 'github.com/stacksjs/postline',
      version,
      platforms: {
        'darwin-arm64': {
          tarball: `binaries/github.com/stacksjs/postline/${version}/darwin-arm64/${archiveName}`,
          sha256: archiveSha256,
          size: archiveBytes.byteLength,
        },
      },
    },
  }
  const pantryReceiptPath = join(pantryDir, 'pantry-registry-receipt.json')
  writeFileSync(pantryReceiptPath, `${JSON.stringify(receipt, null, 2)}\n`)

  const pantryMetadata = {
    name: 'github.com/stacksjs/postline',
    latestVersion: version,
    versions: {
      [version]: {
        platforms: {
          'darwin-arm64': {
            tarball: `binaries/github.com/stacksjs/postline/${version}/darwin-arm64/${archiveName}`,
            sha256: archiveSha256,
            size: archiveBytes.byteLength,
          },
        },
      },
    },
  }

  return {
    tag: `v${version}`,
    version,
    revision,
    dmgPath,
    winPath,
    linuxPath,
    checksumsPath,
    checksumSigPath,
    manifestPath,
    changelogPath,
    pantryReceiptPath,
    pantryArchivePath,
    receipt,
    pantryMetadata,
    dmgBytes,
    winBytes,
    linuxBytes,
    checksumBytes,
    sigBytes,
    manifestBytes,
    archiveBytes,
    coreFiles: [dmgPath, winPath, linuxPath, checksumsPath, checksumSigPath, manifestPath],
  }
}

describe('resumable desktop release delivery (#297)', () => {
  test('validates full semver tags including prereleases and extracts matching changelog notes', () => {
    expect(parseReleaseTag('v1.0.0')).toEqual({ tag: 'v1.0.0', version: '1.0.0', prerelease: false })
    expect(parseReleaseTag('v1.0.0-rc.1+mac')).toEqual({ tag: 'v1.0.0-rc.1+mac', version: '1.0.0-rc.1+mac', prerelease: true })
    expect(() => parseReleaseTag('1.0.0')).toThrow('Invalid release tag')
    expect(() => parseReleaseTag('v01.0.0')).toThrow('Invalid release tag')

    const dir = mkdtempSync(join(tmpdir(), 'postline-changelog-'))
    try {
      const f = makeFixtureFiles(dir, '0.4.0')
      const notes = extractChangelogNotes(f.changelogPath, '0.4.0', 'Summary line.')
      expect(notes).toContain('Summary line.')
      expect(notes).toContain('Resumable desktop release.')
      expect(notes).not.toContain('Older release.')
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('plans full Pantry + GitHub publication on a fresh release with no existing destinations', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-resume-fresh-'))
    const servers = createDisposableServers({ pantryMetadata: null, githubRelease: null })
    try {
      const f = makeFixtureFiles(dir)
      const plan = await planDeliveryResume({
        tag: f.tag,
        revision: f.revision,
        dmgPath: f.dmgPath,
        filePaths: f.coreFiles,
        pantryRegistryUrl: servers.pantryRegistryUrl,
        pantryDomain: 'github.com/stacksjs/postline',
        githubApiBaseUrl: servers.githubApiBaseUrl,
        githubRepo: 'stacksjs/postline',
        githubToken: 'test-gh-token',
      })
      expect(plan.pantry.status).toBe('pending')
      expect(plan.publishPantry).toBe(true)
      expect(plan.syncGitHubOnly).toBe(false)
      expect(plan.github.releaseExists).toBe(false)
      expect(plan.github.missing).toHaveLength(6)
    }
    finally {
      servers.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('rehearses after-feed Pantry success + partial GitHub failure, cleans starter asset, preserves verified assets, and turns second retry into a no-op', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-resume-partial-'))
    const f = makeFixtureFiles(dir)
    const servers = createDisposableServers({
      pantryMetadata: f.pantryMetadata,
      githubRelease: {
        id: 77,
        tag_name: f.tag,
        target_commitish: f.revision,
        name: f.tag,
        body: 'Existing notes',
        prerelease: false,
        assets: [
          // Already uploaded with native GitHub digest.
          { id: 1, name: basename(f.dmgPath), state: 'uploaded', size: f.dmgBytes.byteLength, bytes: f.dmgBytes },
          // Already uploaded without native digest field -> must verify downloaded bytes.
          { id: 2, name: 'checksums.txt', state: 'uploaded', size: f.checksumBytes.byteLength, bytes: f.checksumBytes, omitDigest: true },
          // Interrupted starter upload from the failed attempt.
          { id: 3, name: basename(f.linuxPath), state: 'starter', size: 0, bytes: new Uint8Array(0) },
        ],
      },
    })

    try {
      const plan1 = await planDeliveryResume({
        tag: f.tag,
        revision: f.revision,
        dmgPath: f.dmgPath,
        filePaths: f.coreFiles,
        pantryRegistryUrl: servers.pantryRegistryUrl,
        pantryDomain: 'github.com/stacksjs/postline',
        pantryReceiptPath: f.pantryReceiptPath,
        pantryArchivePath: f.pantryArchivePath,
        githubApiBaseUrl: servers.githubApiBaseUrl,
        githubRepo: 'stacksjs/postline',
        githubToken: 'test-gh-token',
      })
      expect(plan1.pantry.status).toBe('published')
      expect(plan1.pantry.receiptSource).toBe('local')
      expect(plan1.publishPantry).toBe(false)
      expect(plan1.syncGitHubOnly).toBe(true)
      expect(plan1.github.verified.map(file => file.name)).toEqual([basename(f.dmgPath), 'checksums.txt'])
      expect(plan1.github.starterAssetsToDelete.map(asset => asset.name)).toEqual([basename(f.linuxPath)])
      expect(plan1.github.missing).toHaveLength(6)

      const resumed = await resumeGitHubReleaseDelivery({
        tag: f.tag,
        revision: f.revision,
        filePaths: [...f.coreFiles, f.pantryReceiptPath, f.pantryArchivePath],
        githubApiBaseUrl: servers.githubApiBaseUrl,
        githubRepo: 'stacksjs/postline',
        githubToken: 'test-gh-token',
        changelogPath: f.changelogPath,
      })

      expect(resumed.createdRelease).toBe(false)
      expect(resumed.deletedStarterAssets).toEqual([basename(f.linuxPath)])
      expect(resumed.skippedVerifiedAssets).toEqual([basename(f.dmgPath), 'checksums.txt'])
      expect(resumed.uploadedAssets).toHaveLength(6)
      expect(resumed.uploadedAssets).toContain('pantry-registry-receipt.json')
      expect(resumed.uploadedAssets).toContain(basename(f.pantryArchivePath))
      // Already-verified DMG and checksums.txt must never be deleted or re-uploaded.
      expect(servers.calls).not.toContain('DELETE /gh/repos/stacksjs/postline/releases/assets/1')
      expect(servers.calls).not.toContain('DELETE /gh/repos/stacksjs/postline/releases/assets/2')

      // A second retry after completion is an idempotent no-op.
      const plan2 = await planDeliveryResume({
        tag: f.tag,
        revision: f.revision,
        dmgPath: f.dmgPath,
        filePaths: f.coreFiles,
        pantryRegistryUrl: servers.pantryRegistryUrl,
        pantryDomain: 'github.com/stacksjs/postline',
        pantryReceiptPath: f.pantryReceiptPath,
        pantryArchivePath: f.pantryArchivePath,
        githubApiBaseUrl: servers.githubApiBaseUrl,
        githubRepo: 'stacksjs/postline',
        githubToken: 'test-gh-token',
      })
      expect(plan2.publishPantry).toBe(false)
      expect(plan2.syncGitHubOnly).toBe(false)
      expect(plan2.github.missing).toHaveLength(0)
      expect(plan2.github.verified).toHaveLength(8)
    }
    finally {
      servers.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('verifies live Pantry state from a GitHub-hosted receipt when local Pantry artifact is absent, and creates missing prerelease on GitHub', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-resume-gh-receipt-'))
    const f = makeFixtureFiles(dir, '1.0.0-rc.1')
    const receiptBytes = readFileSync(f.pantryReceiptPath)

    // Case 1: Pantry published and GitHub release already has the receipt, but local pantry dir is absent.
    const servers1 = createDisposableServers({
      pantryMetadata: f.pantryMetadata,
      githubRelease: {
        id: 88,
        tag_name: f.tag,
        target_commitish: f.revision,
        name: f.tag,
        body: 'RC',
        prerelease: true,
        assets: [
          { id: 10, name: 'pantry-registry-receipt.json', state: 'uploaded', size: receiptBytes.byteLength, bytes: receiptBytes },
        ],
      },
    })
    try {
      const plan = await planDeliveryResume({
        tag: f.tag,
        revision: f.revision,
        dmgPath: f.dmgPath,
        filePaths: f.coreFiles,
        pantryRegistryUrl: servers1.pantryRegistryUrl,
        pantryDomain: 'github.com/stacksjs/postline',
        githubApiBaseUrl: servers1.githubApiBaseUrl,
        githubRepo: 'stacksjs/postline',
        githubToken: 'test-gh-token',
      })
      expect(plan.pantry.status).toBe('published')
      expect(plan.pantry.receiptSource).toBe('github')
      expect(plan.publishPantry).toBe(false)
      expect(plan.syncGitHubOnly).toBe(true)
    }
    finally {
      servers1.stop()
    }

    // Case 2: Pantry published with preserved local receipt, GitHub release does not exist yet (404).
    const servers2 = createDisposableServers({ pantryMetadata: f.pantryMetadata, githubRelease: null })
    try {
      const result = await resumeGitHubReleaseDelivery({
        tag: f.tag,
        revision: f.revision,
        filePaths: [...f.coreFiles, f.pantryReceiptPath, f.pantryArchivePath],
        githubApiBaseUrl: servers2.githubApiBaseUrl,
        githubRepo: 'stacksjs/postline',
        githubToken: 'test-gh-token',
        changelogPath: f.changelogPath,
      })
      expect(result.createdRelease).toBe(true)
      expect(result.uploadedAssets).toHaveLength(8)
      expect(servers2.getRelease()?.prerelease).toBe(true)
      expect(servers2.getRelease()?.target_commitish).toBe(f.revision)
    }
    finally {
      servers2.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('refuses tag, commit, DMG digest, Pantry conflict, missing receipt, and equal-length GitHub asset mismatches before mutating', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-resume-refuse-'))
    const f = makeFixtureFiles(dir)

    // 1. Existing GitHub asset with SAME length but DIFFERENT bytes and NO digest header.
    const sameLengthTampered = Buffer.from(f.dmgBytes)
    sameLengthTampered[0] = sameLengthTampered[0]! ^ 0xFF
    const serversLength = createDisposableServers({
      pantryMetadata: null,
      githubRelease: {
        id: 50,
        tag_name: f.tag,
        target_commitish: f.revision,
        name: f.tag,
        body: '',
        prerelease: false,
        assets: [
          { id: 1, name: basename(f.dmgPath), state: 'uploaded', size: sameLengthTampered.byteLength, bytes: sameLengthTampered, omitDigest: true },
        ],
      },
    })
    try {
      await expect(planDeliveryResume({
        tag: f.tag,
        revision: f.revision,
        dmgPath: f.dmgPath,
        filePaths: f.coreFiles,
        pantryRegistryUrl: serversLength.pantryRegistryUrl,
        pantryDomain: 'github.com/stacksjs/postline',
        githubApiBaseUrl: serversLength.githubApiBaseUrl,
        githubRepo: 'stacksjs/postline',
        githubToken: 'test-gh-token',
      })).rejects.toThrow('refusing to overwrite a published release artifact')
    }
    finally {
      serversLength.stop()
    }

    // 2. Pantry already lists version with NO receipt anywhere -> refuse unsafe resume.
    const serversNoReceipt = createDisposableServers({ pantryMetadata: f.pantryMetadata, githubRelease: null })
    try {
      await expect(planDeliveryResume({
        tag: f.tag,
        revision: f.revision,
        dmgPath: f.dmgPath,
        filePaths: f.coreFiles,
        pantryRegistryUrl: serversNoReceipt.pantryRegistryUrl,
        pantryDomain: 'github.com/stacksjs/postline',
        githubApiBaseUrl: serversNoReceipt.githubApiBaseUrl,
        githubRepo: 'stacksjs/postline',
        githubToken: 'test-gh-token',
      })).rejects.toThrow('refusing unsafe resume')

      // 3. Revision mismatch against preserved receipt.
      await expect(planDeliveryResume({
        tag: f.tag,
        revision: 'b'.repeat(40),
        dmgPath: f.dmgPath,
        filePaths: f.coreFiles,
        pantryRegistryUrl: serversNoReceipt.pantryRegistryUrl,
        pantryDomain: 'github.com/stacksjs/postline',
        pantryReceiptPath: f.pantryReceiptPath,
        githubApiBaseUrl: serversNoReceipt.githubApiBaseUrl,
        githubRepo: 'stacksjs/postline',
        githubToken: 'test-gh-token',
      })).rejects.toThrow('Pantry receipt revision mismatch')

      // 4. Live Pantry digest conflict vs receipt.
      serversNoReceipt.setPantryMetadata({
        name: 'github.com/stacksjs/postline',
        latestVersion: f.version,
        versions: {
          [f.version]: {
            platforms: {
              'darwin-arm64': {
                tarball: `binaries/github.com/stacksjs/postline/${f.version}/darwin-arm64/Postline-${f.version}-darwin-arm64.tar.gz`,
                sha256: 'f'.repeat(64),
                size: f.archiveBytes.byteLength,
              },
            },
          },
        },
      })
      await expect(planDeliveryResume({
        tag: f.tag,
        revision: f.revision,
        dmgPath: f.dmgPath,
        filePaths: f.coreFiles,
        pantryRegistryUrl: serversNoReceipt.pantryRegistryUrl,
        pantryDomain: 'github.com/stacksjs/postline',
        pantryReceiptPath: f.pantryReceiptPath,
        githubApiBaseUrl: serversNoReceipt.githubApiBaseUrl,
        githubRepo: 'stacksjs/postline',
        githubToken: 'test-gh-token',
      })).rejects.toThrow('Pantry registry digest mismatch')

      // 5. Preserved Pantry archive tampering.
      serversNoReceipt.setPantryMetadata(f.pantryMetadata)
      writeFileSync(f.pantryArchivePath, Buffer.from('corrupted-archive-bytes'))
      await expect(planDeliveryResume({
        tag: f.tag,
        revision: f.revision,
        dmgPath: f.dmgPath,
        filePaths: f.coreFiles,
        pantryRegistryUrl: serversNoReceipt.pantryRegistryUrl,
        pantryDomain: 'github.com/stacksjs/postline',
        pantryReceiptPath: f.pantryReceiptPath,
        pantryArchivePath: f.pantryArchivePath,
        githubApiBaseUrl: serversNoReceipt.githubApiBaseUrl,
        githubRepo: 'stacksjs/postline',
        githubToken: 'test-gh-token',
      })).rejects.toThrow('does not match receipt SHA-256')
    }
    finally {
      serversNoReceipt.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('CLI plan and sync-github write expected GITHUB_OUTPUT keys against disposable servers', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-resume-cli-'))
    const f = makeFixtureFiles(dir)
    const servers = createDisposableServers({ pantryMetadata: f.pantryMetadata, githubRelease: null })
    const ghOutput = join(dir, 'github-output')
    const script = join(import.meta.dir, '../../scripts/desktop-release-resume.ts')
    const runCli = async (args: string[], extraEnv: Record<string, string> = {}) => {
      const child = Bun.spawn([process.execPath, '--no-env-file', script, ...args], {
        env: { ...process.env, GITHUB_TOKEN: 'test-gh-token', ...extraEnv },
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      return { stdout, stderr, exitCode }
    }
    try {
      const planRun = await runCli([
        'plan',
        '--tag', f.tag,
        '--revision', f.revision,
        '--dmg', f.dmgPath,
        ...f.coreFiles.flatMap(file => ['--file', file]),
        '--pantry-receipt', f.pantryReceiptPath,
        '--pantry-archive', f.pantryArchivePath,
        '--pantry-registry', servers.pantryRegistryUrl,
        '--github-api', servers.githubApiBaseUrl,
        '--repo', 'stacksjs/postline',
      ], { GITHUB_OUTPUT: ghOutput })
      expect(planRun.exitCode).toBe(0)
      const outputs = readFileSync(ghOutput, 'utf8')
      expect(outputs).toContain('publish_pantry=false')
      expect(outputs).toContain('sync_github_only=true')
      expect(outputs).toContain('pantry_status=published')
      expect(outputs).toContain('missing_github_count=8')

      const syncRun = await runCli([
        'sync-github',
        '--tag', f.tag,
        '--revision', f.revision,
        ...f.coreFiles.flatMap(file => ['--file', file]),
        '--pantry-receipt', f.pantryReceiptPath,
        '--pantry-archive', f.pantryArchivePath,
        '--changelog', f.changelogPath,
        '--github-api', servers.githubApiBaseUrl,
        '--repo', 'stacksjs/postline',
      ])
      expect(syncRun.exitCode).toBe(0)
      expect(servers.getRelease()?.assets).toHaveLength(8)
    }
    finally {
      servers.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 15_000)
})
