import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'

const NUMBER_PART = '(0|[1-9][0-9]*)'
const PRERELEASE_PART = `(${NUMBER_PART}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)`
const BUILD_PART = '[0-9A-Za-z-]+'
const SEMVER_TAG_PATTERN = new RegExp(`^v${NUMBER_PART}\\.${NUMBER_PART}\\.${NUMBER_PART}(-${PRERELEASE_PART}(\\.${PRERELEASE_PART})*)?(\\+${BUILD_PART}(\\.${BUILD_PART})*)?$`)
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/
const COMMIT_HEX_PATTERN = /^[a-f0-9]{40}$/

export interface LocalReleaseFile {
  readonly name: string
  readonly path: string
  readonly size: number
  readonly sha256: string
}

export interface PantryReceipt {
  readonly schemaVersion?: number
  readonly registryUrl?: string
  readonly domain?: string
  readonly version?: string
  readonly sourceRevision?: string
  readonly archive?: string
  readonly sourceArtifact?: {
    readonly filename?: string
    readonly size?: number
    readonly sha256?: string
  }
  readonly publication?: {
    readonly success?: boolean
    readonly domain?: string
    readonly version?: string
    readonly platforms?: Record<string, {
      readonly tarball?: string
      readonly sha256?: string
      readonly size?: number
    }>
  }
}

export interface VerifiedPantryReceipt {
  readonly domain: string
  readonly version: string
  readonly sourceRevision: string
  readonly archiveName: string
  readonly archiveSha256: string
  readonly archiveSize: number
}

export interface PantryMetadata {
  readonly name?: string
  readonly latestVersion?: string
  readonly versions?: Record<string, {
    readonly platforms?: Record<string, {
      readonly tarball?: string
      readonly sha256?: string
      readonly size?: number
    }>
  }>
}

export interface PantryResumeState {
  readonly status: 'pending' | 'published'
  readonly shouldPublishPantry: boolean
  readonly liveSha256?: string
  readonly liveSize?: number
  readonly receiptSource?: 'local' | 'github'
}

export interface GitHubReleaseAsset {
  readonly id: number
  readonly name: string
  readonly state: string
  readonly size: number
  readonly digest?: string | null
  readonly url?: string
  readonly browser_download_url?: string
}

export interface GitHubReleaseRecord {
  readonly id: number
  readonly tag_name: string
  readonly target_commitish?: string
  readonly upload_url: string
  readonly html_url?: string
  readonly assets: readonly GitHubReleaseAsset[]
}

export interface GitHubReleaseResumePlan {
  readonly releaseExists: boolean
  readonly releaseId: number | null
  readonly uploadUrl: string | null
  readonly verified: readonly LocalReleaseFile[]
  readonly missing: readonly LocalReleaseFile[]
  readonly starterAssetsToDelete: readonly GitHubReleaseAsset[]
  readonly remoteReceiptAsset: GitHubReleaseAsset | null
}

export interface DeliveryResumePlan {
  readonly tag: string
  readonly version: string
  readonly revision: string
  readonly pantry: PantryResumeState
  readonly github: GitHubReleaseResumePlan
  readonly publishPantry: boolean
  readonly syncGitHubOnly: boolean
  readonly files: readonly LocalReleaseFile[]
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export function parseReleaseTag(tag: string): { tag: string, version: string, prerelease: boolean } {
  const trimmed = tag.trim()
  if (!SEMVER_TAG_PATTERN.test(trimmed) || /[\r\n]/.test(trimmed))
    throw new Error(`Invalid release tag: ${tag}. Expected vX.Y.Z semver format.`)
  const version = trimmed.slice(1)
  return { tag: trimmed, version, prerelease: version.includes('-') }
}

export function assertCommitRevision(revision: string): string {
  const trimmed = revision.trim().toLowerCase()
  if (!COMMIT_HEX_PATTERN.test(trimmed))
    throw new Error(`Invalid source revision: ${revision}. Expected a 40-character Git commit SHA.`)
  return trimmed
}

export function sha256Bytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function describeLocalFile(filePath: string): LocalReleaseFile {
  const resolved = resolve(filePath)
  if (!existsSync(resolved))
    throw new Error(`Release artifact does not exist: ${resolved}`)
  const stats = statSync(resolved)
  if (!stats.isFile() || stats.size <= 0)
    throw new Error(`Release artifact must be a non-empty file: ${resolved}`)
  const bytes = readFileSync(resolved)
  return {
    name: basename(resolved),
    path: resolved,
    size: bytes.byteLength,
    sha256: sha256Bytes(bytes),
  }
}

export function collectLocalReleaseFiles(filePaths: readonly string[]): LocalReleaseFile[] {
  const seen = new Set<string>()
  const files: LocalReleaseFile[] = []
  for (const raw of filePaths) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const file = describeLocalFile(trimmed)
    if (seen.has(file.name))
      throw new Error(`Duplicate release asset name: ${file.name}`)
    seen.add(file.name)
    files.push(file)
  }
  if (!files.length)
    throw new Error('At least one verified release file is required.')
  return files
}

export function verifyPantryReceiptPayload(
  payload: unknown,
  expected: {
    domain: string
    version: string
    sourceRevision: string
    dmg: LocalReleaseFile
    archivePath?: string
    platform?: string
  },
): VerifiedPantryReceipt {
  if (!payload || typeof payload !== 'object')
    throw new Error('Pantry publication receipt is not a JSON object.')
  const receipt = payload as PantryReceipt
  const platform = expected.platform ?? 'darwin-arm64'

  if (receipt.domain !== expected.domain)
    throw new Error(`Pantry receipt domain mismatch: expected ${expected.domain}, got ${receipt.domain ?? 'none'}.`)
  if (receipt.version !== expected.version)
    throw new Error(`Pantry receipt version mismatch: expected ${expected.version}, got ${receipt.version ?? 'none'}.`)
  if ((receipt.sourceRevision ?? '').toLowerCase() !== expected.sourceRevision.toLowerCase())
    throw new Error(`Pantry receipt revision mismatch: expected ${expected.sourceRevision}, got ${receipt.sourceRevision ?? 'none'}.`)

  const source = receipt.sourceArtifact
  if (!source || source.filename !== expected.dmg.name || source.size !== expected.dmg.size || (source.sha256 ?? '').toLowerCase() !== expected.dmg.sha256)
    throw new Error(`Pantry receipt source DMG mismatch for ${expected.dmg.name}: expected ${expected.dmg.sha256} (${expected.dmg.size} bytes).`)

  const published = receipt.publication
  const target = published?.platforms?.[platform]
  const archiveSha256 = (target?.sha256 ?? '').toLowerCase()
  if (published?.success !== true || !target || !SHA256_HEX_PATTERN.test(archiveSha256) || typeof target.size !== 'number' || target.size <= 0)
    throw new Error(`Pantry receipt is missing a completed ${platform} publication entry.`)

  const archiveName = receipt.archive || (target.tarball ? basename(target.tarball) : '')
  if (!archiveName)
    throw new Error('Pantry receipt does not name its published archive.')

  if (expected.archivePath && existsSync(expected.archivePath)) {
    const localArchive = describeLocalFile(expected.archivePath)
    if (localArchive.name !== archiveName || localArchive.size !== target.size || localArchive.sha256 !== archiveSha256)
      throw new Error(`Preserved Pantry archive ${localArchive.name} does not match receipt SHA-256 ${archiveSha256}.`)
  }

  return {
    domain: expected.domain,
    version: expected.version,
    sourceRevision: expected.sourceRevision,
    archiveName,
    archiveSha256,
    archiveSize: target.size,
  }
}

function parseGitHubDigest(digest: string | null | undefined): string | null {
  if (!digest) return null
  const match = /^sha256:([a-f0-9]{64})$/i.exec(digest.trim())
  return match ? match[1]!.toLowerCase() : null
}

function githubHeaders(token: string, accept = 'application/vnd.github+json'): Record<string, string> {
  return {
    'Accept': accept,
    'Authorization': `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'postline-release-resume',
  }
}

async function fetchGitHubAssetBytes(
  asset: GitHubReleaseAsset,
  token: string,
  fetcher: FetchLike,
): Promise<Uint8Array> {
  const targetUrl = asset.url || asset.browser_download_url
  if (!targetUrl)
    throw new Error(`GitHub release asset ${asset.name} has no downloadable URL to verify its SHA-256 digest.`)
  const headers = asset.url
    ? githubHeaders(token, 'application/octet-stream')
    : { 'Authorization': `Bearer ${token}`, 'User-Agent': 'postline-release-resume' }
  const response = await fetcher(targetUrl, { headers, redirect: 'follow' })
  if (!response.ok)
    throw new Error(`Could not download GitHub release asset ${asset.name} to verify its digest (HTTP ${response.status}).`)
  return new Uint8Array(await response.arrayBuffer())
}

async function resolveRemoteAssetSha256(
  asset: GitHubReleaseAsset,
  token: string,
  fetcher: FetchLike,
): Promise<{ sha256: string, bytes?: Uint8Array }> {
  const apiDigest = parseGitHubDigest(asset.digest)
  if (apiDigest) return { sha256: apiDigest }
  // Never accept matching byte length alone without cryptographic digest proof.
  const bytes = await fetchGitHubAssetBytes(asset, token, fetcher)
  return { sha256: sha256Bytes(bytes), bytes }
}

export async function fetchGitHubReleaseByTag(options: {
  apiBaseUrl: string
  repo: string
  tag: string
  token: string
  fetcher?: FetchLike
}): Promise<GitHubReleaseRecord | null> {
  const fetcher = options.fetcher ?? fetch
  const base = options.apiBaseUrl.replace(/\/+$/, '')
  const url = `${base}/repos/${options.repo}/releases/tags/${encodeURIComponent(options.tag)}`
  const response = await fetcher(url, { headers: githubHeaders(options.token) })
  if (response.status === 404) return null
  if (!response.ok)
    throw new Error(`Could not inspect GitHub release ${options.tag} (HTTP ${response.status}).`)
  const record = await response.json() as GitHubReleaseRecord
  if (record.tag_name !== options.tag)
    throw new Error(`GitHub release tag mismatch: expected ${options.tag}, got ${record.tag_name}.`)
  return record
}

export async function planGitHubReleaseResume(options: {
  apiBaseUrl: string
  repo: string
  tag: string
  files: readonly LocalReleaseFile[]
  token: string
  fetcher?: FetchLike
}): Promise<GitHubReleaseResumePlan> {
  const fetcher = options.fetcher ?? fetch
  const release = await fetchGitHubReleaseByTag(options)
  if (!release) {
    return {
      releaseExists: false,
      releaseId: null,
      uploadUrl: null,
      verified: [],
      missing: [...options.files],
      starterAssetsToDelete: [],
      remoteReceiptAsset: null,
    }
  }

  const assetsByName = new Map<string, GitHubReleaseAsset[]>()
  for (const asset of release.assets ?? []) {
    const existing = assetsByName.get(asset.name) ?? []
    existing.push(asset)
    assetsByName.set(asset.name, existing)
  }

  const verified: LocalReleaseFile[] = []
  const missing: LocalReleaseFile[] = []
  const starterAssetsToDelete: GitHubReleaseAsset[] = []

  for (const localFile of options.files) {
    const matches = assetsByName.get(localFile.name) ?? []
    const uploaded = matches.filter(asset => asset.state === 'uploaded')
    const incomplete = matches.filter(asset => asset.state !== 'uploaded')
    starterAssetsToDelete.push(...incomplete)

    if (uploaded.length > 1)
      throw new Error(`GitHub release ${options.tag} has multiple uploaded assets named ${localFile.name}.`)

    const remote = uploaded[0]
    if (!remote) {
      missing.push(localFile)
      continue
    }

    const { sha256: remoteSha256 } = await resolveRemoteAssetSha256(remote, options.token, fetcher)
    if (remote.size !== localFile.size || remoteSha256 !== localFile.sha256) {
      throw new Error(
        `Existing GitHub release asset ${localFile.name} has SHA-256 ${remoteSha256} (${remote.size} bytes), `
        + `expected ${localFile.sha256} (${localFile.size} bytes); refusing to overwrite a published release artifact.`,
      )
    }
    verified.push(localFile)
  }

  const remoteReceiptAsset = (assetsByName.get('pantry-registry-receipt.json') ?? [])
    .find(asset => asset.state === 'uploaded') ?? null

  return {
    releaseExists: true,
    releaseId: release.id,
    uploadUrl: release.upload_url.replace(/\{[^}]*\}/g, ''),
    verified,
    missing,
    starterAssetsToDelete,
    remoteReceiptAsset,
  }
}

export async function inspectPantryResumeState(options: {
  registryUrl: string
  domain: string
  version: string
  sourceRevision: string
  dmg: LocalReleaseFile
  receiptPath?: string
  archivePath?: string
  remoteReceiptAsset?: GitHubReleaseAsset | null
  githubToken?: string
  platform?: string
  fetcher?: FetchLike
}): Promise<PantryResumeState> {
  const fetcher = options.fetcher ?? fetch
  const platform = options.platform ?? 'darwin-arm64'
  const base = options.registryUrl.replace(/\/+$/, '')
  const metadataUrl = `${base}/binaries/${options.domain}/metadata.json`
  const response = await fetcher(metadataUrl, { headers: { 'Accept': 'application/json', 'User-Agent': 'postline-release-resume' } })
  if (response.status === 404)
    return { status: 'pending', shouldPublishPantry: true }
  if (!response.ok)
    throw new Error(`Could not inspect Pantry registry metadata at ${metadataUrl} (HTTP ${response.status}).`)

  const metadata = await response.json() as PantryMetadata
  const live = metadata.versions?.[options.version]?.platforms?.[platform]
  if (!live)
    return { status: 'pending', shouldPublishPantry: true }

  const liveSha256 = (live.sha256 ?? '').toLowerCase()
  if (!SHA256_HEX_PATTERN.test(liveSha256) || typeof live.size !== 'number' || live.size <= 0)
    throw new Error(`Pantry metadata for ${options.domain}@${options.version} (${platform}) is missing a valid SHA-256 digest.`)

  let receiptPayload: unknown = null
  let receiptSource: 'local' | 'github' | undefined

  if (options.receiptPath && existsSync(options.receiptPath)) {
    receiptPayload = JSON.parse(readFileSync(options.receiptPath, 'utf8'))
    receiptSource = 'local'
  }
  else if (options.remoteReceiptAsset && options.githubToken) {
    const bytes = await fetchGitHubAssetBytes(options.remoteReceiptAsset, options.githubToken, fetcher)
    receiptPayload = JSON.parse(Buffer.from(bytes).toString('utf8'))
    receiptSource = 'github'
  }

  if (!receiptPayload) {
    throw new Error(
      `Pantry already lists ${options.domain}@${options.version} (${liveSha256}), `
      + 'but no verifiable pantry-registry-receipt.json matches this DMG and commit; refusing unsafe resume.',
    )
  }

  const verifiedReceipt = verifyPantryReceiptPayload(receiptPayload, {
    domain: options.domain,
    version: options.version,
    sourceRevision: options.sourceRevision,
    dmg: options.dmg,
    archivePath: options.archivePath,
    platform,
  })

  if (verifiedReceipt.archiveSha256 !== liveSha256 || verifiedReceipt.archiveSize !== live.size) {
    throw new Error(
      `Pantry registry digest mismatch for ${options.domain}@${options.version}: `
      + `registry serves ${liveSha256} (${live.size} bytes), receipt recorded ${verifiedReceipt.archiveSha256} (${verifiedReceipt.archiveSize} bytes).`,
    )
  }

  return {
    status: 'published',
    shouldPublishPantry: false,
    liveSha256,
    liveSize: live.size,
    receiptSource,
  }
}

export function extractChangelogNotes(changelogPath: string | undefined, version: string, fallbackNotes: string): string {
  if (!changelogPath || !existsSync(changelogPath))
    return fallbackNotes
  const content = readFileSync(changelogPath, 'utf8')
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const heading = new RegExp(`^##\\s+(?:\\[?v?${escaped}\\]?)(?:\\s|\\(|$).*$`, 'm')
  const match = heading.exec(content)
  if (!match) return fallbackNotes
  const start = match.index + match[0].length
  const rest = content.slice(start)
  const nextHeading = /^##\s+/m.exec(rest)
  const body = (nextHeading ? rest.slice(0, nextHeading.index) : rest).trim()
  return body ? `${fallbackNotes}\n\n${body}` : fallbackNotes
}

function contentTypeForAsset(name: string): string {
  if (name.endsWith('.json')) return 'application/json'
  if (name.endsWith('.txt')) return 'text/plain; charset=utf-8'
  if (name.endsWith('.zip')) return 'application/zip'
  if (name.endsWith('.tar.gz') || name.endsWith('.tgz')) return 'application/gzip'
  return 'application/octet-stream'
}

export async function planDeliveryResume(options: {
  tag: string
  revision: string
  dmgPath: string
  filePaths: readonly string[]
  pantryRegistryUrl: string
  pantryDomain: string
  pantryReceiptPath?: string
  pantryArchivePath?: string
  githubApiBaseUrl: string
  githubRepo: string
  githubToken: string
  fetcher?: FetchLike
}): Promise<DeliveryResumePlan> {
  const { tag, version } = parseReleaseTag(options.tag)
  const revision = assertCommitRevision(options.revision)
  const dmg = describeLocalFile(options.dmgPath)

  const candidatePaths = [...options.filePaths]
  if (options.pantryReceiptPath && existsSync(options.pantryReceiptPath))
    candidatePaths.push(options.pantryReceiptPath)
  if (options.pantryArchivePath && existsSync(options.pantryArchivePath))
    candidatePaths.push(options.pantryArchivePath)

  const files = collectLocalReleaseFiles(candidatePaths)
  if (!files.some(file => file.path === dmg.path))
    throw new Error(`Verified DMG ${dmg.name} must be included in the release files.`)

  const github = await planGitHubReleaseResume({
    apiBaseUrl: options.githubApiBaseUrl,
    repo: options.githubRepo,
    tag,
    files,
    token: options.githubToken,
    fetcher: options.fetcher,
  })

  const pantry = await inspectPantryResumeState({
    registryUrl: options.pantryRegistryUrl,
    domain: options.pantryDomain,
    version,
    sourceRevision: revision,
    dmg,
    receiptPath: options.pantryReceiptPath,
    archivePath: options.pantryArchivePath,
    remoteReceiptAsset: github.remoteReceiptAsset,
    githubToken: options.githubToken,
    fetcher: options.fetcher,
  })

  const publishPantry = pantry.shouldPublishPantry
  const syncGitHubOnly = !publishPantry && (!github.releaseExists || github.missing.length > 0 || github.starterAssetsToDelete.length > 0)

  return {
    tag,
    version,
    revision,
    pantry,
    github,
    publishPantry,
    syncGitHubOnly,
    files,
  }
}

export async function resumeGitHubReleaseDelivery(options: {
  tag: string
  revision: string
  filePaths: readonly string[]
  githubApiBaseUrl: string
  githubRepo: string
  githubToken: string
  notes?: string
  changelogPath?: string
  fetcher?: FetchLike
}): Promise<{
  releaseId: number
  createdRelease: boolean
  deletedStarterAssets: string[]
  uploadedAssets: string[]
  skippedVerifiedAssets: string[]
}> {
  const fetcher = options.fetcher ?? fetch
  const { tag, version, prerelease } = parseReleaseTag(options.tag)
  const revision = assertCommitRevision(options.revision)
  const files = collectLocalReleaseFiles(options.filePaths)
  const apiBase = options.githubApiBaseUrl.replace(/\/+$/, '')

  const plan = await planGitHubReleaseResume({
    apiBaseUrl: apiBase,
    repo: options.githubRepo,
    tag,
    files,
    token: options.githubToken,
    fetcher,
  })

  let releaseId = plan.releaseId
  let uploadUrl = plan.uploadUrl
  let createdRelease = false

  if (!plan.releaseExists) {
    const fallbackNotes = options.notes?.trim()
      || `Postline ${version} for macOS (Apple Silicon), Windows (x64), and Linux (x64).`
    const body = extractChangelogNotes(options.changelogPath, version, fallbackNotes)
    const createResponse = await fetcher(`${apiBase}/repos/${options.githubRepo}/releases`, {
      method: 'POST',
      headers: {
        ...githubHeaders(options.githubToken),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        tag_name: tag,
        target_commitish: revision,
        name: tag,
        body,
        draft: false,
        prerelease,
      }),
    })
    if (!createResponse.ok)
      throw new Error(`Could not create GitHub release ${tag} (HTTP ${createResponse.status}).`)
    const created = await createResponse.json() as GitHubReleaseRecord
    releaseId = created.id
    uploadUrl = created.upload_url.replace(/\{[^}]*\}/g, '')
    createdRelease = true
  }

  if (!releaseId || !uploadUrl)
    throw new Error(`GitHub release ${tag} did not return a valid release ID and upload URL.`)

  const deletedStarterAssets: string[] = []
  for (const starter of plan.starterAssetsToDelete) {
    const delResponse = await fetcher(`${apiBase}/repos/${options.githubRepo}/releases/assets/${starter.id}`, {
      method: 'DELETE',
      headers: githubHeaders(options.githubToken),
    })
    if (!delResponse.ok && delResponse.status !== 404)
      throw new Error(`Could not remove incomplete GitHub release asset ${starter.name} (HTTP ${delResponse.status}).`)
    deletedStarterAssets.push(starter.name)
  }

  const uploadedAssets: string[] = []
  for (const file of plan.missing) {
    const bytes = readFileSync(file.path)
    const actualSha256 = sha256Bytes(bytes)
    if (bytes.byteLength !== file.size || actualSha256 !== file.sha256)
      throw new Error(`Release artifact changed during upload: ${file.name}.`)

    const separator = uploadUrl.includes('?') ? '&' : '?'
    const targetUrl = `${uploadUrl}${separator}name=${encodeURIComponent(file.name)}`
    const uploadResponse = await fetcher(targetUrl, {
      method: 'POST',
      headers: {
        ...githubHeaders(options.githubToken),
        'Content-Type': contentTypeForAsset(file.name),
      },
      body: bytes,
    })
    if (!uploadResponse.ok)
      throw new Error(`Could not upload GitHub release asset ${file.name} (HTTP ${uploadResponse.status}).`)
    const uploaded = await uploadResponse.json() as GitHubReleaseAsset
    if (uploaded.state !== 'uploaded' || uploaded.size !== file.size)
      throw new Error(`Uploaded GitHub release asset ${file.name} reported incomplete state ${uploaded.state} (${uploaded.size} bytes).`)
    const uploadedDigest = parseGitHubDigest(uploaded.digest)
    if (uploadedDigest && uploadedDigest !== file.sha256)
      throw new Error(`Uploaded GitHub release asset ${file.name} digest mismatch: got ${uploadedDigest}, expected ${file.sha256}.`)
    uploadedAssets.push(file.name)
  }

  // Post-check: verify every expected file is present on the release with exact SHA-256.
  const finalPlan = await planGitHubReleaseResume({
    apiBaseUrl: apiBase,
    repo: options.githubRepo,
    tag,
    files,
    token: options.githubToken,
    fetcher,
  })
  if (!finalPlan.releaseExists || finalPlan.missing.length > 0 || finalPlan.starterAssetsToDelete.length > 0)
    throw new Error(`GitHub release ${tag} is still missing verified assets: ${finalPlan.missing.map(f => f.name).join(', ')}.`)

  return {
    releaseId,
    createdRelease,
    deletedStarterAssets,
    uploadedAssets,
    skippedVerifiedAssets: plan.verified.map(file => file.name),
  }
}

function writeGitHubOutput(outputs: Record<string, string>): void {
  const outputPath = process.env.GITHUB_OUTPUT
  if (!outputPath) return
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}`).join('\n')
  appendFileSync(outputPath, `${lines}\n`)
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2)
  if (command !== 'plan' && command !== 'sync-github')
    throw new Error('Usage: bun scripts/desktop-release-resume.ts <plan|sync-github> --tag <vX.Y.Z> --revision <sha> --file <path>...')

  const { values } = parseArgs({
    args: rest,
    options: {
      tag: { type: 'string' },
      revision: { type: 'string' },
      dmg: { type: 'string' },
      file: { type: 'string', multiple: true },
      repo: { type: 'string', default: process.env.GITHUB_REPOSITORY ?? 'stacksjs/postline' },
      'github-api': { type: 'string', default: process.env.GITHUB_API_URL ?? 'https://api.github.com' },
      'pantry-registry': { type: 'string', default: process.env.PANTRY_REGISTRY_URL ?? 'https://registry.pantry.dev' },
      'pantry-domain': { type: 'string', default: 'github.com/stacksjs/postline' },
      'pantry-receipt': { type: 'string' },
      'pantry-archive': { type: 'string' },
      changelog: { type: 'string' },
      notes: { type: 'string' },
    },
  })

  const token = (process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? '').trim()
  if (!token)
    throw new Error('Set GITHUB_TOKEN before planning or resuming GitHub release delivery.')
  if (!values.tag || !values.revision || !values.file?.length)
    throw new Error('Provide --tag, --revision, and at least one --file.')

  if (command === 'plan') {
    if (!values.dmg)
      throw new Error('Provide --dmg when planning Pantry and GitHub delivery.')
    const plan = await planDeliveryResume({
      tag: values.tag,
      revision: values.revision,
      dmgPath: values.dmg,
      filePaths: values.file,
      pantryRegistryUrl: values['pantry-registry']!,
      pantryDomain: values['pantry-domain']!,
      pantryReceiptPath: values['pantry-receipt'],
      pantryArchivePath: values['pantry-archive'],
      githubApiBaseUrl: values['github-api']!,
      githubRepo: values.repo!,
      githubToken: token,
    })

    writeGitHubOutput({
      publish_pantry: String(plan.publishPantry),
      sync_github_only: String(plan.syncGitHubOnly),
      pantry_status: plan.pantry.status,
      verified_github_count: String(plan.github.verified.length),
      missing_github_count: String(plan.github.missing.length),
    })

    // eslint-disable-next-line no-console
    console.log(
      `Release ${plan.tag}: pantry=${plan.pantry.status}, `
      + `github verified=${plan.github.verified.length}, missing=${plan.github.missing.length}, `
      + `starter=${plan.github.starterAssetsToDelete.length} `
      + `(publish_pantry=${plan.publishPantry}, sync_github_only=${plan.syncGitHubOnly}).`,
    )
    return
  }

  const filePaths = [...values.file]
  if (values['pantry-receipt'] && existsSync(values['pantry-receipt']))
    filePaths.push(values['pantry-receipt'])
  if (values['pantry-archive'] && existsSync(values['pantry-archive']))
    filePaths.push(values['pantry-archive'])

  const result = await resumeGitHubReleaseDelivery({
    tag: values.tag,
    revision: values.revision,
    filePaths,
    githubApiBaseUrl: values['github-api']!,
    githubRepo: values.repo!,
    githubToken: token,
    notes: values.notes,
    changelogPath: values.changelog,
  })

  // eslint-disable-next-line no-console
  console.log(
    `GitHub release ${values.tag} synchronized: created=${result.createdRelease}, `
    + `uploaded=${result.uploadedAssets.length}, skipped=${result.skippedVerifiedAssets.length}, `
    + `cleaned_starter=${result.deletedStarterAssets.length}.`,
  )
}

if (import.meta.main)
  await main()
