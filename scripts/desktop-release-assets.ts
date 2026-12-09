import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { verifyAppDeploymentTarget } from './macos-deployment-target'

const root = process.cwd()
const [mode, tag, output] = process.argv.slice(2)
if ((mode !== 'preview' && mode !== 'prepare' && mode !== 'release') || !tag || !output || process.argv.length !== 5)
  throw new Error('Usage: bun scripts/desktop-release-assets.ts <preview|prepare|release> <vX.Y.Z> <new-output-directory>')

const destination = resolve(output)
const { version } = await Bun.file(join(root, 'package.json')).json() as { version: string }
const number = '(0|[1-9][0-9]*)'
const prerelease = `(${number}|[0-9]*[A-Za-z-][0-9A-Za-z-]*)`
const tagPattern = new RegExp(`^v${number}\\.${number}\\.${number}(-${prerelease}(\\.${prerelease})*)?(\\+[0-9A-Za-z-]+(\\.[0-9A-Za-z-]+)*)?$`)
if (!tagPattern.test(tag) || /[\r\n]/.test(tag) || tag !== `v${version}`)
  throw new Error('The release tag must match package.json.')
if (existsSync(destination))
  throw new Error('Choose a new directory for the desktop artifacts.')

function git(...args: string[]): string {
  const result = Bun.spawnSync(['git', ...args], { cwd: root, stderr: 'inherit' })
  if (result.exitCode !== 0) throw new Error(`Git ${args[0]} failed.`)
  return result.stdout.toString().trim()
}

async function run(label: string, command: string[], env = process.env): Promise<void> {
  console.log(`\n▸ ${label}`)
  const child = Bun.spawn(command, { cwd: root, env, stdout: 'inherit', stderr: 'inherit' })
  if (await child.exited !== 0) throw new Error(`${label} failed.`)
}

if (git('status', '--porcelain', '--untracked-files=normal'))
  throw new Error('Build the desktop artifacts from a clean checkout.')

const publishing = mode === 'release'
const preparing = mode === 'prepare'
const signedRelease = publishing || preparing
const revision = git('rev-parse', 'HEAD')
if (signedRelease) {
  const repository = 'https://github.com/stacksjs/postline.git'
  const ref = `refs/tags/${tag}`
  const tags = new Map(git('ls-remote', '--exit-code', repository, ref, `${ref}^{}`).split('\n').map(line => {
    const [sha, name] = line.split('\t')
    return [name, sha]
  }))
  if ((tags.get(`${ref}^{}`) ?? tags.get(ref)) !== revision)
    throw new Error('Check out the approved tag from GitHub before building.')
  git('fetch', '--quiet', '--no-tags', repository, 'main')
  git('merge-base', '--is-ancestor', revision, 'FETCH_HEAD')
  const publicationCheck = join(import.meta.dir, 'publication-check.ts')
  await run('Check GitHub Actions CI on the approved tag', [process.execPath, publicationCheck, '--tag-ci-only', tag])
}

const identity = process.env.DESKTOP_SIGNING_IDENTITY ?? ''
if (!/^[a-f0-9]{40}$/i.test(identity) && !identity.startsWith('Developer ID Application: '))
  throw new Error('Set DESKTOP_SIGNING_IDENTITY to the approved Developer ID certificate name or fingerprint.')
const hasNotaryApiKey = ['1', 'true', 'yes'].includes((process.env.DESKTOP_NOTARIZE ?? '').trim().toLowerCase())
  && Boolean(process.env.APP_STORE_CONNECT_API_KEY_ID?.trim())
  && Boolean(process.env.APP_STORE_CONNECT_API_ISSUER_ID?.trim())
  && Boolean(process.env.APP_STORE_CONNECT_API_KEY?.trim() || process.env.APP_STORE_CONNECT_API_KEY_PATH?.trim())
if (signedRelease && !process.env.DESKTOP_NOTARY_PROFILE && !hasNotaryApiKey)
  throw new Error('Set DESKTOP_NOTARY_PROFILE or DESKTOP_NOTARIZE=1 with APP_STORE_CONNECT_API_KEY_ID, APP_STORE_CONNECT_API_ISSUER_ID, and APP_STORE_CONNECT_API_KEY.')
if (signedRelease && !process.env.POSTLINE_UPDATES_BUCKET)
  throw new Error('Set POSTLINE_UPDATES_BUCKET to the Postline update bucket.')

async function updateSecret(name: string, envName: string): Promise<string> {
  const fromEnv = process.env[envName]?.trim()
  if (fromEnv) return fromEnv
  const value = await Bun.secrets.get({ service: 'postline-desktop-updates', name })
  if (!value) throw new Error(`Missing release secret ${envName} (and Keychain entry ${name}).`)
  return value
}

await run('Install the locked dependencies', [process.execPath, 'install', '--frozen-lockfile'])
if (preparing) {
  const help = Bun.spawnSync(['./buddy', 'release:desktop', '--help'], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
  const text = help.stdout.toString() + help.stderr.toString()
  if (help.exitCode !== 0 || !text.includes('--prepare-only') || !text.includes('--publish-prepared'))
    throw new Error('Installed @stacksjs/buddy must support --prepare-only and --publish-prepared for staged desktop releases.')
}
await run('Build the app', [process.execPath, 'scripts/build-desktop-release.ts'], {
  ...process.env,
  DESKTOP_BUILD_NUMBER: git('rev-list', '--count', 'HEAD'),
})

const app = join(root, 'storage/framework/desktop/webview/darwin-arm64/Postline.app')
const plist = join(app, 'Contents/Info.plist')
verifyAppDeploymentTarget(app)

await run('Verify the app signature', ['codesign', '--verify', '--deep', '--strict', app])
const signature = Bun.spawnSync(['codesign', '--display', '--verbose=4', app], { cwd: root })
if (signature.exitCode !== 0 || !/^Authority=Developer ID Application:/m.test(signature.stderr.toString() + '\n' + signature.stdout.toString()))
  throw new Error('The app needs a Developer ID Application signature.')
const plistVersion = Bun.spawnSync(['/usr/libexec/PlistBuddy', '-c', 'Print :CFBundleShortVersionString', plist])
if (plistVersion.exitCode !== 0 || plistVersion.stdout.toString().trim() !== version)
  throw new Error('The built app version must match the release tag.')

const checkSource = join(import.meta.dir, 'desktop-check.ts')
const checkScript = resolve(import.meta.dir) === resolve(root, 'scripts')
  ? checkSource
  : join(root, 'storage/framework/desktop/webview/.build/desktop-check.ts')
if (checkScript !== checkSource) {
  await mkdir(dirname(checkScript), { recursive: true })
  await copyFile(checkSource, checkScript)
}
try {
  await run('Check the compiled agent', [process.execPath, checkScript], {
    ...process.env,
    POSTLINE_DESKTOP_ROOT: root,
    POSTLINE_SKIP_VIEWS: '1',
  })
}
finally {
  if (checkScript !== checkSource) await rm(checkScript, { force: true })
}

await mkdir(dirname(destination), { recursive: true })
const stage = await mkdtemp(join(dirname(destination), '.postline-release-'))
try {
  if (signedRelease) await run('Check the production update feed', [process.execPath, 'scripts/desktop-feed-check.ts'])
  const signingEnv = { ...process.env, DESKTOP_UPDATE_PRIVATE_KEY: await updateSecret('main', 'DESKTOP_UPDATE_PRIVATE_KEY') }
  await run(
    preparing ? 'Notarize and prepare the signed update' : publishing ? 'Notarize and publish the signed update' : 'Prepare the local release preview',
    [
      './buddy', 'release:desktop', '--target', 'darwin-arm64', '--skip-build', '--channel', 'stable',
      ...(preparing ? ['--prepare-only'] : publishing ? [] : ['--dry-run']),
    ],
    {
      ...signingEnv,
      DESKTOP_RELEASE_DRY_RUN: signedRelease ? '0' : '1',
      ...(signedRelease ? {
        POSTLINE_UPDATES_ACCESS_KEY_ID: await updateSecret('storage-access-key-id', 'POSTLINE_UPDATES_ACCESS_KEY_ID'),
        POSTLINE_UPDATES_SECRET_ACCESS_KEY: await updateSecret('storage-secret-access-key', 'POSTLINE_UPDATES_SECRET_ACCESS_KEY'),
      } : {}),
    },
  )
  if (publishing) await run('Verify the published update', [process.execPath, 'scripts/desktop-feed-check.ts', version])

  const releaseRoot = join(root, 'storage/framework/desktop/webview/release')
  const artifacts = join(releaseRoot, 'darwin-arm64')
  const dmgName = `Postline-${version}-arm64.dmg`
  const dmg = join(stage, `Postline-${version}-macos-arm64.dmg`)
  await copyFile(join(artifacts, dmgName), dmg)
  await copyFile(join(artifacts, 'latest.json'), join(stage, 'release-manifest.json'))
  if (preparing) {
    const preparedTarget = join(stage, 'prepared', 'darwin-arm64')
    await mkdir(preparedTarget, { recursive: true })
    await copyFile(join(releaseRoot, 'release-index.json'), join(stage, 'prepared', 'release-index.json'))
    for (const file of await readdir(artifacts)) {
      if (file === dmgName) continue
      await copyFile(join(artifacts, file), join(preparedTarget, file))
    }
  }
  await run('Verify the disk image', ['hdiutil', 'verify', dmg])
  if (signedRelease) {
    await run('Verify the notarization staple', ['xcrun', 'stapler', 'validate', dmg])
    await run('Verify Gatekeeper acceptance', ['spctl', '--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=2', dmg])
  }
  await run('Sign and verify the checksums', [process.execPath, 'scripts/release-checksums.ts', 'sign', dmg], signingEnv)
  await rename(stage, destination)
}
finally {
  await rm(stage, { recursive: true, force: true })
}
console.log(`\n${signedRelease ? 'Verified release' : 'Local preview'} artifacts in ${destination}.`)
