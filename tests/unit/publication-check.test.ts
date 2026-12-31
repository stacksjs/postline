import { describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import {
  generateUpdateKeypair,
  prepareDesktopUpdateManifest,
  publishPreparedDesktopUpdate,
  signDesktopReleaseIndex,
  type UpdateStore,
  verifyDesktopReleaseIndex,
} from '@stacksjs/desktop-build'
import { ciState } from '../../scripts/publication-check'

const root = join(import.meta.dir, '../..')
type WorkflowStep = { name?: string, run?: string, uses?: string, with?: Record<string, string> }
const workflow = Bun.YAML.parse(readFileSync(join(root, '.github/workflows/release.yml'), 'utf8')) as {
  on: { push: { tags: string[] }, workflow_dispatch: unknown }
  concurrency: { group: string, queue: string, 'cancel-in-progress': boolean }
  jobs: {
    ci: { uses: string }
    desktop: { steps: WorkflowStep[] }
    'desktop-windows': { 'runs-on': string, steps: WorkflowStep[] }
    'desktop-linux': { 'runs-on': string, steps: WorkflowStep[] }
    'testflight': { 'needs': string[], 'runs-on': string, 'steps': Array<WorkflowStep & { if?: string, env?: Record<string, string> }> }
    feed: { needs: string, steps: WorkflowStep[] }
    publish: { needs: string[], steps: WorkflowStep[] }
  }
}

function releaseStep(name: string): string {
  const shell = workflow.jobs.desktop.steps.find(step => step.name === name)?.run
  if (!shell) throw new Error(`Missing release workflow step ${name}`)
  return shell
}

function releaseFixture(run: (fixture: {
  directory: string
  checkout: string
  env: Record<string, string | undefined>
  git: (...args: string[]) => string
}) => void): void {
  const directory = mkdtempSync(join(tmpdir(), 'postline-release-gate-'))
  const checkout = join(directory, 'source')
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Postline release fixture',
    GIT_AUTHOR_EMAIL: 'release@example.test',
    GIT_COMMITTER_NAME: 'Postline release fixture',
    GIT_COMMITTER_EMAIL: 'release@example.test',
    LC_ALL: 'C',
  }
  try {
    mkdirSync(checkout)
    const git = (...args: string[]): string => {
      const child = Bun.spawnSync(['git', ...args], { cwd: checkout, env })
      if (child.exitCode !== 0) throw new Error(child.stderr.toString())
      return child.stdout.toString().trim()
    }
    git('init', '--initial-branch=main')
    writeFileSync(join(checkout, '.gitignore'), 'dist/\n')
    git('add', '.gitignore')
    git('commit', '-m', 'Initial release fixture')
    run({ directory, checkout, env, git })
  }
  finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

function artifactFixture(run: (fixture: {
  output: string
  runArtifact: (tag?: string) => string
  git: (...args: string[]) => string
}) => void): void {
  releaseFixture(({ directory, checkout, env, git }) => {
    const script = join(checkout, 'scripts/desktop-release-assets.ts')
    const output = join(directory, 'artifacts')
    mkdirSync(join(checkout, 'scripts'))
    writeFileSync(script, readFileSync(join(root, 'scripts/desktop-release-assets.ts')))
    writeFileSync(join(checkout, 'scripts/macos-deployment-target.ts'), readFileSync(join(root, 'scripts/macos-deployment-target.ts')))
    writeFileSync(join(checkout, 'scripts/publication-check.ts'), "throw new Error('GitHub Actions CI verdict fixture')\n")
    writeFileSync(join(checkout, 'package.json'), '{"version":"1.0.0"}\n')
    git('add', 'scripts', 'package.json')
    git('commit', '-m', 'Add the artifact command')
    const remote = join(directory, 'remote.git')
    git('init', '--bare', '--initial-branch=main', remote)
    git('remote', 'add', 'origin', remote)
    git('config', `url.${remote}.insteadOf`, 'https://github.com/stacksjs/postline.git')
    git('push', 'origin', 'main')
    git('tag', '-a', 'v1.0.0', '-m', 'Approved fixture tag')

    const runArtifact = (tag = 'v1.0.0'): string => {
      const result = Bun.spawnSync([
        process.execPath, '--no-env-file', script, 'release', tag, output,
      ], { cwd: checkout, env })
      expect(result.exitCode).not.toBe(0)
      return result.stderr.toString()
    }
    run({ git, output, runArtifact })
  })
}

describe('the release gate (#234)', () => {
  test('waits for the newest CI workflow on the exact main commit', () => {
    const passed = { run_number: 41, head_sha: 'expected', head_branch: 'main', status: 'completed', conclusion: 'success' }
    const failed = { ...passed, run_number: 42, conclusion: 'failure' }
    const pending = { ...failed, status: 'pending', conclusion: null }
    expect(ciState([passed, pending], 'expected')).toBe('pending')
    expect(ciState([failed, passed], 'expected')).toBe('failure')
    expect(ciState([passed, { ...failed, head_branch: 'old-branch' }, { ...pending, head_sha: 'other' }], 'expected')).toBe('success')
    expect(ciState([passed], 'other')).toBe('missing')
  })

  test('buddy release runs it before bumping', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    expect(pkg.scripts['publication:check']).toBe('bun scripts/publication-check.ts')
  })

  test('GitHub Actions CI and release workflows replace ReviewOS cleanly', () => {
    expect(existsSync(join(root, '.reviewos/workflows'))).toBe(false)
    const ci = Bun.YAML.parse(readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')) as {
      on: { push: { branches: string[] }, workflow_call: unknown }
      concurrency: { group: string, 'cancel-in-progress': string }
    }
    expect(ci.on.push).toEqual({ branches: ['main'] })
    expect(ci.concurrency.group).toBe('ci-${{ github.ref }}')
    expect(ci.concurrency['cancel-in-progress']).toBe("${{ github.event_name == 'pull_request' }}")
    expect(workflow.on.push.tags).toEqual(['v*'])
    expect(workflow.jobs.ci.uses).toBe('./.github/workflows/ci.yml')
  })

  test('the workflow writes outputs only for a valid tag push or checked main dispatch', () => {
    releaseFixture(({ directory, checkout, env, git }) => {
      const output = join(directory, 'outputs')
      const revision = git('rev-parse', 'HEAD')
      const runDispatch = (tag: string, ref = 'refs/heads/main', sha = revision) => {
        writeFileSync(output, '')
        return Bun.spawnSync(['/bin/bash', '-c', releaseStep('Resolve tag and version')], {
          cwd: checkout,
          env: { ...env, EVENT_NAME: 'workflow_dispatch', INPUT_TAG: tag, RELEASE_REF: ref, RELEASE_SHA: sha, GITHUB_OUTPUT: output },
        })
      }
      const runTagPush = (tag: string, sha = revision) => {
        writeFileSync(output, '')
        return Bun.spawnSync(['/bin/bash', '-c', releaseStep('Resolve tag and version')], {
          cwd: checkout,
          env: { ...env, EVENT_NAME: 'push', INPUT_TAG: '', RELEASE_REF: `refs/tags/${tag}`, RELEASE_SHA: sha, GITHUB_OUTPUT: output },
        })
      }
      for (const tag of ['v1.0.0', 'v1.0.0-rc.1+mac']) {
        expect(runDispatch(tag).exitCode).toBe(0)
        expect(readFileSync(output, 'utf8')).toBe(`tag=${tag}\nversion=${tag.slice(1)}\n`)
        expect(runTagPush(tag).exitCode).toBe(0)
        expect(readFileSync(output, 'utf8')).toBe(`tag=${tag}\nversion=${tag.slice(1)}\n`)
      }
      for (const tag of ['1.0.0', 'v1', 'v01.0.0', 'v1.0.0-01', 'v1.0.0\nextra line', 'v1.0.0\n']) {
        expect(runDispatch(tag).exitCode).toBe(1)
        expect(readFileSync(output, 'utf8')).toBe('')
      }
      expect(runDispatch('v1.0.0', 'refs/heads/preview').exitCode).toBe(1)
      expect(readFileSync(output, 'utf8')).toBe('')
      expect(runDispatch('v1.0.0', 'refs/heads/main', '0'.repeat(40)).exitCode).toBe(1)
      expect(readFileSync(output, 'utf8')).toBe('')
    })
  })

  test('the workflow builds an approved main tag from a shallow runner checkout', () => {
    releaseFixture(({ directory, checkout, env, git }) => {
      const main = git('rev-parse', 'HEAD')
      git('tag', '-a', 'v0.1.0', '-m', 'Approved fixture tag')
      git('commit', '--allow-empty', '-m', 'Advance main')
      const unmerged = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Unmerged fixture')
      git('tag', 'v0.1.1', unmerged)
      const shallow = join(directory, 'runner')
      git('clone', '--branch', 'main', '--depth=1', '--no-tags', `file://${checkout}`, shallow)
      expect(git('-C', shallow, 'rev-parse', '--is-shallow-repository')).toBe('true')
      const githubOutput = join(directory, 'github-output')
      const run = (tag: string, eventName: string) => Bun.spawnSync(['/bin/bash', '-c', releaseStep('Prepare the approved tag')], {
        cwd: shallow,
        env: { ...env, TAG: tag, RUNNER_TEMP: directory, GITHUB_OUTPUT: githubOutput, EVENT_NAME: eventName, RELEASE_SHA: main },
      })
      const worktree = join(directory, 'postline-release')
      expect(run('v0.1.0', 'push').exitCode).toBe(0)
      expect(git('-C', worktree, 'rev-parse', 'HEAD')).toBe(main)
      expect(readFileSync(githubOutput, 'utf8')).toBe(`revision=${main}\n`)
      git('-C', shallow, 'worktree', 'remove', worktree)
      const rejected = run('v0.1.1', 'workflow_dispatch')
      expect(rejected.exitCode).toBe(1)
      expect(rejected.stderr.toString()).toContain('must point to a commit on main')
      expect(existsSync(worktree)).toBe(false)
    })
  })

  test('publication rejects untracked source while allowing ignored build output', () => {
    releaseFixture(({ directory, checkout, env }) => {
      const preload = join(directory, 'ci-fixture.ts')
      writeFileSync(preload, `globalThis.fetch = async (address) => {
        const url = new URL(address)
        if (!url.pathname.endsWith('/actions/workflows/ci.yml/runs') || url.searchParams.get('branch') !== 'main') throw new Error('Expected the main CI workflow')
        return Response.json({ workflow_runs: [{ run_number: 1, head_branch: 'main', head_sha: url.searchParams.get('head_sha'), status: 'completed', conclusion: 'success' }] })
      }`)
      const run = () => Bun.spawnSync([
        process.execPath, '--no-env-file', '--preload', preload, join(root, 'scripts/publication-check.ts'), '--ci-only',
      ], { cwd: checkout, env })
      mkdirSync(join(checkout, 'dist'))
      writeFileSync(join(checkout, 'dist/build.html'), 'generated output')
      expect(run().exitCode).toBe(0)
      writeFileSync(join(checkout, 'unreviewed.ts'), 'export const fixture = true\n')
      const rejected = run()
      expect(rejected.exitCode).toBe(1)
      expect(rejected.stderr.toString()).toContain('the working tree has uncommitted changes')
    })
  })

  test('a tagged release checks the actual reusable CI job before the workflow finishes', () => {
    releaseFixture(({ directory, checkout, env }) => {
      const preload = join(directory, 'tag-ci-fixture.ts')
      writeFileSync(preload, `globalThis.fetch = async (address) => {
        const url = new URL(address)
        if (url.pathname.endsWith('/actions/workflows/release.yml/runs') && url.searchParams.get('event') === 'push') {
          const run = { head_sha: url.searchParams.get('head_sha'), status: 'in_progress' }
          return Response.json({ workflow_runs: [
            { ...run, id: 8, run_number: 8, head_branch: 'v0.1.0' },
            { ...run, id: 9, run_number: 9, head_branch: 'v1.0.0' },
          ] })
        }
        if (url.pathname.endsWith('/actions/runs/9/jobs') && url.searchParams.get('filter') === 'latest')
          return Response.json({ jobs: [
            { name: 'CI / CI', status: 'completed', conclusion: process.env.TEST_TAG_CI_RESULT },
            { name: 'Desktop DMG (macOS arm64)', status: 'in_progress' },
          ] })
        throw new Error('Expected the exact tagged release workflow and its jobs')
      }`)
      const run = (conclusion: string) => Bun.spawnSync([
        process.execPath, '--no-env-file', '--preload', preload, join(root, 'scripts/publication-check.ts'), '--tag-ci-only', 'v1.0.0',
      ], { cwd: checkout, env: { ...env, TEST_TAG_CI_RESULT: conclusion } })
      expect(run('success').exitCode).toBe(0)
      const rejected = run('failure')
      expect(rejected.exitCode).toBe(1)
      expect(rejected.stderr.toString()).toContain('Publish a commit CI passed.')
    })
  })

  test('the artifact command rejects a mismatched version or a tag missing on GitHub', () => {
    artifactFixture(({ output, runArtifact }) => {
      expect(runArtifact('v1.0.1')).toContain('must match package.json')
      expect(runArtifact()).toContain('Git ls-remote failed')
      expect(existsSync(output)).toBe(false)
    })
  })

  test('the artifact command checks GitHub Actions CI after verifying an approved tag on main', () => {
    artifactFixture(({ git, output, runArtifact }) => {
      git('push', 'origin', 'refs/tags/v1.0.0')
      expect(runArtifact()).toContain('GitHub Actions CI verdict fixture')
      expect(existsSync(output)).toBe(false)
    })
  })

  test('the artifact command rejects a checkout that differs from the approved tag', () => {
    artifactFixture(({ git, output, runArtifact }) => {
      git('push', 'origin', 'refs/tags/v1.0.0')
      const unmerged = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Unmerged fixture')
      git('switch', '--detach', unmerged)
      expect(runArtifact()).toContain('Check out the approved tag from GitHub')
      expect(existsSync(output)).toBe(false)
    })
  })

  test('the artifact command rejects a GitHub tag outside main', () => {
    artifactFixture(({ git, output, runArtifact }) => {
      const unmerged = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Unmerged fixture')
      git('switch', '--detach', unmerged)
      git('tag', '-f', 'v1.0.0')
      git('push', 'origin', 'refs/tags/v1.0.0')
      expect(runArtifact()).toContain('Git merge-base failed')
      expect(existsSync(output)).toBe(false)
    })
  })

  test('the release requires all signing, notarization, update, and Pantry secrets before building', () => {
    const { steps } = workflow.jobs.desktop
    const check = steps.findIndex(step => step.name === 'Check release secrets')
    expect(check).toBeGreaterThanOrEqual(0)
    expect(check).toBeLessThan(steps.findIndex(step => step.name === 'Build and verify the release artifacts'))
    const shell = releaseStep('Check release secrets')
    const fullEnv = {
      PANTRY_TOKEN: 'pantry-fixture',
      APPLE_APPLICATION_CERTIFICATE: 'cert-fixture',
      APPLE_CERTIFICATE_PASSWORD: 'pass-fixture',
      APP_STORE_CONNECT_API_KEY_ID: 'keyid-fixture',
      APP_STORE_CONNECT_ISSUER_ID: 'issuer-fixture',
      APP_STORE_CONNECT_PRIVATE_KEY: 'key-fixture',
      DESKTOP_UPDATE_PRIVATE_KEY: 'update-key-fixture',
      POSTLINE_UPDATES_ACCESS_KEY_ID: 's3-key-fixture',
      POSTLINE_UPDATES_SECRET_ACCESS_KEY: 's3-secret-fixture',
    }
    const absentPantry = Bun.spawnSync(['/bin/bash', '-c', shell], { env: { ...fullEnv, PANTRY_TOKEN: '' } })
    expect(absentPantry.exitCode).toBe(1)
    expect(absentPantry.stderr.toString()).toContain('PANTRY_TOKEN')
    const ready = Bun.spawnSync(['/bin/bash', '-c', shell], { env: fullEnv })
    expect(ready.exitCode).toBe(0)
    expect(ready.stdout.toString() + ready.stderr.toString()).toBe('')
  })

  test('queues approved tags and manual retries on the same stable feed', () => {
    expect(workflow.concurrency).toEqual({
      group: 'postline-desktop-stable',
      queue: 'max',
      'cancel-in-progress': false,
    })
  })

  test('retains staged notarized artifacts before publishing the feed, and resumes feed or Pantry/GitHub safely (#297)', () => {
    const { desktop, feed, publish: publication } = workflow.jobs
    const desktopBuild = desktop.steps.find(step => step.name === 'Build and verify the release artifacts')
    expect(desktopBuild?.run).toContain('bun "$release_driver" prepare "$TAG" "$target"')
    const save = desktop.steps.find(step => step.name === 'Preserve the verified release artifacts')
    expect(save?.with?.name).toBe('postline-desktop-${{ steps.version.outputs.tag }}')
    expect(save?.with?.path).toContain('storage/framework/desktop-dmg/release-manifest.json')
    expect(save?.with?.path).toContain('storage/framework/desktop-dmg/prepared')

    expect(feed.needs).toBe('desktop')
    const feedResolve = feed.steps.findIndex(step => step.name === 'Resolve the release being published')
    const feedDownload = feed.steps.findIndex(step => step.name === 'Download the verified release artifacts')
    const feedPublish = feed.steps.findIndex(step => step.name === 'Verify and publish the prepared signed update feed')
    expect(feedResolve).toBeGreaterThanOrEqual(0)
    expect(feedDownload).toBeGreaterThan(feedResolve)
    expect(feed.steps[feedDownload]?.with?.name).toBe('postline-desktop-${{ steps.release.outputs.tag }}')
    expect(feed.steps[feedDownload]?.with?.['run-id']).toBe('${{ steps.release.outputs.run }}')
    expect(feedPublish).toBeGreaterThan(feedDownload)
    expect(feed.steps[feedPublish]?.run).toContain('bun scripts/release-checksums.ts verify "$DMG"')
    expect(feed.steps[feedPublish]?.run).toContain('bun scripts/desktop-feed-check.ts --manifest')
    expect(feed.steps[feedPublish]?.run).toContain('./buddy release:desktop --target darwin-arm64 --skip-build --channel stable --publish-prepared')
    expect(feed.steps[feedPublish]?.run).toContain('bun scripts/desktop-feed-check.ts "$VERSION" "$REVISION"')

    const { steps } = publication
    expect(publication.needs).toEqual(['desktop', 'desktop-windows', 'desktop-linux', 'feed'])
    expect(workflow.jobs['desktop-windows']['runs-on']).toBe('windows-latest')
    expect(workflow.jobs['desktop-windows'].steps.find(step => step.name === 'Build and verify the slim Windows bundle')?.run).toContain('build-desktop-windows.ts')
    expect(workflow.jobs['desktop-windows'].steps.find(step => step.name === 'Preserve the verified Windows release artifact')?.with?.name).toBe('postline-desktop-windows-${{ steps.version.outputs.tag }}')
    expect(workflow.jobs['desktop-linux']['runs-on']).toBe('ubuntu-24.04')
    expect(workflow.jobs['desktop-linux'].steps.find(step => step.name === 'Build and verify the slim Linux bundle')?.run).toContain('bun scripts/build-desktop-linux.ts')
    expect(workflow.jobs['desktop-linux'].steps.find(step => step.name === 'Preserve the verified Linux release artifact')?.with?.name).toBe('postline-desktop-linux-${{ steps.version.outputs.tag }}')

    // The Mac App Store build rides along on every tag without holding anything back.
    const testflight = workflow.jobs.testflight
    expect(testflight.needs).toEqual(['ci'])
    expect(testflight['runs-on']).toBe('macos-15')
    expect(publication.needs).not.toContain('testflight')
    expect(workflow.jobs.feed.needs).not.toContain('testflight')
    const store = (name: string) => testflight.steps.find(step => step.name === name)
    expect(store('Check the Mac App Store secrets')?.run).toContain('APPLE_MAS_INSTALLER_CERTIFICATE')
    expect(store('Build the Mac App Store app')?.env?.DESKTOP_DISTRIBUTION).toBe('app-store')
    expect(store('Build the Mac App Store app')?.run).toContain('bun scripts/build-desktop-release.ts')
    const upload = store('Sign, upload, and hand the build to TestFlight')
    expect(upload?.if).toBe("steps.secrets.outputs.ready == 'true'")
    expect(upload?.run).toContain('./buddy desktop:apple publish')
    expect(upload?.run).toContain('--app storage/framework/desktop/webview/darwin-arm64/Postline.app')
    expect(upload?.run).toContain('--build-number next')

    const resolve = steps.findIndex(step => step.name === 'Resolve the release being published')
    const download = steps.findIndex(step => step.name === 'Download the verified release artifacts')
    const downloadWindows = steps.findIndex(step => step.name === 'Download the verified Windows release artifact')
    const downloadLinux = steps.findIndex(step => step.name === 'Download the verified Linux release artifact')
    const downloadPantry = steps.findIndex(step => step.name === 'Download any preserved Pantry receipt and archive')
    const verify = steps.findIndex(step => step.name === 'Recheck the tag and signed disk image')
    const planStep = steps.findIndex(step => step.name === 'Plan idempotent Pantry and GitHub delivery')
    const publishIdx = steps.findIndex(step => step.name === 'Publish to Pantry registry and GitHub release')
    const resumeGitHubIdx = steps.findIndex(step => step.name === 'Resume GitHub release delivery without overwriting verified assets')
    const preservePantry = steps.find(step => step.name === 'Preserve the Pantry publication receipt')
    expect(resolve).toBeGreaterThanOrEqual(0)
    expect(download).toBeGreaterThan(resolve)
    expect(downloadWindows).toBeGreaterThan(resolve)
    expect(downloadLinux).toBeGreaterThan(resolve)
    expect(downloadPantry).toBeGreaterThan(resolve)
    expect(steps[download]?.with?.name).toBe('postline-desktop-${{ steps.release.outputs.tag }}')
    expect(steps[download]?.with?.['run-id']).toBe('${{ steps.release.outputs.run }}')
    expect(steps[downloadWindows]?.with?.name).toBe('postline-desktop-windows-${{ steps.release.outputs.tag }}')
    expect(steps[downloadWindows]?.with?.['run-id']).toBe('${{ steps.release.outputs.windows_run }}')
    expect(steps[downloadLinux]?.with?.name).toBe('postline-desktop-linux-${{ steps.release.outputs.tag }}')
    expect(steps[downloadLinux]?.with?.['run-id']).toBe('${{ steps.release.outputs.linux_run }}')
    expect(steps[downloadPantry]?.with?.name).toBe('postline-pantry-${{ steps.release.outputs.tag }}')
    expect(verify).toBeGreaterThan(download)
    expect(verify).toBeGreaterThan(downloadWindows)
    expect(verify).toBeGreaterThan(downloadLinux)
    expect(steps[verify]?.run).toContain('bun scripts/release-checksums.ts verify "$DMG"')
    expect(steps[verify]?.run).toContain('bun scripts/release-checksums.ts sign "$DMG" "$WINDOWS_ZIP" "$LINUX_TAR"')
    expect(steps[verify]?.run).toContain('bun scripts/release-checksums.ts verify "$DMG" "$WINDOWS_ZIP" "$LINUX_TAR"')
    expect(steps[verify]?.run).toContain('bun scripts/desktop-feed-check.ts --manifest')
    expect(planStep).toBeGreaterThan(verify)
    expect(steps[planStep]?.run).toContain('bun scripts/desktop-release-resume.ts')
    expect(publishIdx).toBeGreaterThan(planStep)
    expect(resumeGitHubIdx).toBeGreaterThan(publishIdx)
    expect(steps[resumeGitHubIdx]?.run).toContain('sync-github')
    expect(preservePantry?.with?.path).toContain('release-pantry-receipt')
    expect(preservePantry?.with?.path).toContain('release-pantry-archive')
    const publish = steps[publishIdx]
    const pantryPin = 'pantry-pm/pantry/packages/action@ef9d492ee366febb53b100ae6b69af84a805c7a0'
    for (const job of [desktop, workflow.jobs['desktop-linux'], testflight, feed, publication]) {
      for (const step of job.steps) {
        if (step.uses?.startsWith('pantry-pm/pantry/packages/action@')) {
          expect(step.uses).toBe(pantryPin)
          expect(String(step.with?.version)).toBe('0.11.239')
        }
      }
    }
    expect(String(steps[0]?.with?.['fetch-depth'])).toBe('0')
    expect(publish?.uses).toBe(pantryPin)
    expect(publish?.with?.release).toBe('true')
    expect(publish?.with?.['release-changelog']).toBe('auto')
    expect(publish?.with?.['release-attach-changelog']).toBe('section')
    expect(publish?.with?.token).toBe('${{ secrets.PANTRY_TOKEN }}')
    expect(publish?.with?.['release-token']).toBe('${{ secrets.GITHUB_TOKEN }}')
    expect(publish?.with?.['release-pantry']).toBe('true')
    expect(publish?.with?.['release-pantry-domain']).toBe('github.com/stacksjs/postline')
    expect(publish?.with?.['release-pantry-artifact']).toBe('${{ steps.release.outputs.dmg }}')
    expect(publish?.with?.['release-files']).toContain('${{ steps.release.outputs.dmg }}')
    expect(publish?.with?.['release-files']).toContain('${{ steps.release.outputs.windows }}')
    expect(publish?.with?.['release-files']).toContain('${{ steps.release.outputs.linux }}')
    expect(publish?.with?.['release-files']).toContain('storage/framework/desktop-dmg/checksums.txt')
    expect(publish?.with?.['release-files']).toContain('storage/framework/desktop-dmg/checksums.txt.sig')
    expect(publish?.with?.['release-files']).toContain('storage/framework/desktop-dmg/release-manifest.json')
    expect(publish?.with?.['release-source-revision']).toBe('${{ steps.release.outputs.revision }}')
  })

  test('the feed job refuses a tampered installer before touching --publish-prepared and hands intact artifacts cleanly (#297)', () => {
    releaseFixture(({ directory, checkout, env, git }) => {
      const feedShell = workflow.jobs.feed.steps.find(step => step.name === 'Verify and publish the prepared signed update feed')?.run
      if (!feedShell) throw new Error('Missing feed publish step')
      const { privateKey, publicKey } = generateUpdateKeypair()
      const buddyLog = join(directory, 'buddy-calls.log')
      const binDir = join(directory, 'bin')
      mkdirSync(binDir)
      const stubXcrun = join(binDir, 'xcrun')
      writeFileSync(stubXcrun, '#!/bin/sh\nexit 0\n')
      chmodSync(stubXcrun, 0o755)
      const stubBun = join(binDir, 'bun')
      writeFileSync(stubBun, `#!/bin/sh
if [ "$1" = "install" ]; then exit 0; fi
exec "${process.execPath}" --no-env-file "$@"
`)
      chmodSync(stubBun, 0o755)

      mkdirSync(join(checkout, 'scripts'), { recursive: true })
      mkdirSync(join(checkout, 'config'), { recursive: true })
      writeFileSync(join(checkout, 'config/desktop.ts'), `export const RELEASE_UPDATE_PUBLIC_KEY = ${JSON.stringify(publicKey)}\nexport default { webview: { updates: { feedUrl: 'https://updates.example.test', publicKeys: { main: RELEASE_UPDATE_PUBLIC_KEY } } } }\n`)
      writeFileSync(join(checkout, 'scripts/release-checksums.ts'), readFileSync(join(root, 'scripts/release-checksums.ts')))
      writeFileSync(join(checkout, 'scripts/desktop-feed-check.ts'), `
import process from 'node:process'
if (process.argv[2] === '--manifest') process.exit(0)
if (process.argv[2] !== '1.0.0') process.exit(1)
`)
      writeFileSync(join(checkout, 'buddy'), `#!/bin/sh
printf '%s\\n' "$*" >> "${buddyLog}"
test -f storage/framework/desktop/webview/release/release-index.json
test -f storage/framework/desktop/webview/release/darwin-arm64/Postline-1.0.0-arm64.dmg
test -f storage/framework/desktop/webview/release/darwin-arm64/Postline-1.0.0-darwin-arm64.zip
exit 0
`)
      chmodSync(join(checkout, 'buddy'), 0o755)
      git('add', 'config', 'scripts', 'buddy')
      git('commit', '-m', 'Add release feed harness')
      const revision = git('rev-parse', 'HEAD')
      const remote = join(directory, 'remote.git')
      git('init', '--bare', '--initial-branch=main', remote)
      git('remote', 'add', 'origin', remote)
      git('push', 'origin', 'main')
      git('tag', '-a', 'v1.0.0', '-m', 'v1.0.0')
      git('push', 'origin', 'refs/tags/v1.0.0')

      const artifactDir = join(checkout, 'storage/framework/desktop-dmg')
      const preparedTarget = join(artifactDir, 'prepared/darwin-arm64')
      mkdirSync(preparedTarget, { recursive: true })
      const dmgPath = join(artifactDir, 'Postline-1.0.0-macos-arm64.dmg')
      const dmgBytes = Buffer.from('notarized-dmg-bytes-v1.0.0')
      writeFileSync(dmgPath, dmgBytes)
      writeFileSync(join(artifactDir, 'release-manifest.json'), JSON.stringify({ version: '1.0.0', sourceRevision: revision }))
      writeFileSync(join(artifactDir, 'prepared/release-index.json'), JSON.stringify({ index: '{}' }))
      writeFileSync(join(preparedTarget, 'Postline-1.0.0-darwin-arm64.zip'), Buffer.from('update-zip-bytes'))

      const sign = Bun.spawnSync([process.execPath, '--no-env-file', join(checkout, 'scripts/release-checksums.ts'), 'sign', dmgPath], {
        cwd: checkout,
        env: { ...env, DESKTOP_UPDATE_PRIVATE_KEY: privateKey },
      })
      expect(sign.exitCode).toBe(0)

      const runFeed = () => Bun.spawnSync(['/bin/bash', '-c', feedShell], {
        cwd: checkout,
        env: {
          ...env,
          PATH: `${binDir}:${process.env.PATH ?? ''}`,
          RUNNER_TEMP: directory,
          TAG: 'v1.0.0',
          VERSION: '1.0.0',
          REVISION: revision,
          DMG: 'storage/framework/desktop-dmg/Postline-1.0.0-macos-arm64.dmg',
        },
      })

      writeFileSync(dmgPath, Buffer.from('tampered-dmg-bytes'))
      const tampered = runFeed()
      expect(tampered.exitCode).not.toBe(0)
      expect(existsSync(buddyLog)).toBe(false)

      writeFileSync(dmgPath, dmgBytes)
      const ok = runFeed()
      expect(ok.exitCode).toBe(0)
      expect(readFileSync(buddyLog, 'utf8')).toContain('release:desktop --target darwin-arm64 --skip-build --channel stable --publish-prepared')
    })
  }, 15_000)

  test('the feed resume resolver accepts prerelease tags on main and rejects unmerged tags (#297)', () => {
    releaseFixture(({ directory, checkout, env, git }) => {
      const resolveShell = workflow.jobs.feed.steps.find(step => step.name === 'Resolve the release being published')?.run
      if (!resolveShell) throw new Error('Missing feed resolve step')
      const remote = join(directory, 'remote.git')
      git('init', '--bare', '--initial-branch=main', remote)
      git('remote', 'add', 'origin', remote)
      git('push', 'origin', 'main')
      const mainCommit = git('rev-parse', 'HEAD')
      git('tag', '-a', 'v1.0.0-rc.1', '-m', 'RC tag on main')
      git('push', 'origin', 'refs/tags/v1.0.0-rc.1')

      const unmerged = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Unmerged branch commit')
      git('tag', 'v1.0.0-rc.2', unmerged)
      git('push', 'origin', 'refs/tags/v1.0.0-rc.2')

      const ghOutput = join(directory, 'feed-resolve-output')
      const runResolve = (tag: string, ref = 'refs/heads/main', sha = mainCommit) => {
        writeFileSync(ghOutput, '')
        return Bun.spawnSync(['/bin/bash', '-c', resolveShell], {
          cwd: checkout,
          env: {
            ...env,
            BUILT_TAG: '',
            BUILT_VERSION: '',
            BUILT_REVISION: '',
            RESUME_TAG: tag,
            RESUME_RUN: '123456',
            EVENT_NAME: 'workflow_dispatch',
            RELEASE_REF: ref,
            RELEASE_SHA: sha,
            GITHUB_OUTPUT: ghOutput,
          },
        })
      }

      expect(runResolve('v1.0.0-rc.1').exitCode).toBe(0)
      const output = readFileSync(ghOutput, 'utf8')
      expect(output).toContain('tag=v1.0.0-rc.1')
      expect(output).toContain('version=1.0.0-rc.1')
      expect(output).toContain(`revision=${mainCommit}`)
      expect(output).toContain('run=123456')

      const rejectedUnmerged = runResolve('v1.0.0-rc.2')
      expect(rejectedUnmerged.exitCode).not.toBe(0)
      expect(rejectedUnmerged.stderr.toString()).toContain('must point to a commit on main')

      const rejectedBranch = runResolve('v1.0.0-rc.1', 'refs/heads/feature')
      expect(rejectedBranch.exitCode).not.toBe(0)
    })
  })

  test('prepared update publication verifies original signature and bytes and refuses tampering (#297)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postline-staged-feed-'))
    try {
      const { privateKey, publicKey } = generateUpdateKeypair()
      const revision = 'a'.repeat(40)
      const version = '0.2.1'
      const targetDir = join(dir, 'darwin-arm64')
      mkdirSync(targetDir, { recursive: true })
      const updateFile = `Postline-${version}-darwin-arm64.zip`
      const updatePath = join(targetDir, updateFile)
      const updateBytes = Buffer.from('signed-update-archive-bytes')
      writeFileSync(updatePath, updateBytes)

      const objects = new Map<string, Uint8Array>()
      let failOnceKey: string | null = null
      const store: UpdateStore = {
        async read(key) {
          const value = objects.get(key)
          return value ? Buffer.from(value).toString('utf8') : null
        },
        async write(key, contents) {
          if (failOnceKey === key) {
            failOnceKey = null
            throw new Error(`Simulated transient failure on ${key}`)
          }
          objects.set(key, typeof contents === 'string' ? Buffer.from(contents, 'utf8') : new Uint8Array(contents))
        },
        async publicUrl(key) {
          return `https://updates.postline.dev/${key}`
        },
        async open(key) {
          const value = objects.get(key)
          if (!value) return null
          return {
            size: value.byteLength,
            async stream() {
              return new ReadableStream({
                start(controller) {
                  controller.enqueue(value)
                  controller.close()
                },
              })
            },
          }
        },
      }

      const updates = {
        feedUrl: 'https://updates.postline.dev/api/updates',
        artifactBaseUrl: 'https://updates.postline.dev',
        publicKeys: { main: publicKey },
      }
      const manifest = await prepareDesktopUpdateManifest({
        store,
        platform: 'darwin',
        architecture: 'arm64',
        channel: 'stable',
        prefix: 'desktop-updates',
        artifactBaseUrl: updates.artifactBaseUrl,
        feedUrl: updates.feedUrl,
        artifact: updatePath,
        version,
        sourceRevision: revision,
        privateKey,
        keyId: 'main',
      })
      const indexPayload = JSON.stringify({ appName: 'Postline', version, sourceRevision: revision, channel: 'stable', targets: [{ target: 'darwin-arm64', manifest, updateFile }] })
      const indexSig = signDesktopReleaseIndex(indexPayload, 'main', privateKey)
      expect(() => verifyDesktopReleaseIndex(indexPayload, 'main', indexSig, updates.publicKeys)).not.toThrow()
      expect(() => verifyDesktopReleaseIndex(`${indexPayload} `, 'main', indexSig, updates.publicKeys)).toThrow()

      const publish = () => publishPreparedDesktopUpdate({
        store,
        platform: 'darwin',
        architecture: 'arm64',
        channel: 'stable',
        prefix: 'desktop-updates',
        artifactBaseUrl: updates.artifactBaseUrl,
        feedUrl: updates.feedUrl,
        artifact: updatePath,
        manifest,
        trustedKeys: updates.publicKeys,
      })

      // Tampering with staged update bytes is refused before any write.
      writeFileSync(updatePath, Buffer.from('tampered-update-bytes'))
      await expect(publish()).rejects.toThrow()
      expect(objects.size).toBe(0)

      // Restoring exact bytes and simulating a mid-feed failure lets a retry succeed cleanly.
      writeFileSync(updatePath, updateBytes)
      failOnceKey = 'desktop-updates/stable/darwin-arm64/latest.json'
      await expect(publish()).rejects.toThrow('Simulated transient failure')

      await publish()
      expect(objects.has('desktop-updates/stable/darwin-arm64/latest.json')).toBe(true)
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('release-checksums signs and verifies macOS, Windows, and Linux artifacts together and detects tampering', () => {
    releaseFixture(({ checkout, env }) => {
      const { privateKey, publicKey } = generateUpdateKeypair()
      mkdirSync(join(checkout, 'scripts'), { recursive: true })
      mkdirSync(join(checkout, 'config'), { recursive: true })
      writeFileSync(join(checkout, 'config/desktop.ts'), `export const RELEASE_UPDATE_PUBLIC_KEY = ${JSON.stringify(publicKey)}\n`)
      writeFileSync(join(checkout, 'scripts/release-checksums.ts'), readFileSync(join(root, 'scripts/release-checksums.ts')))

      const dmgDir = join(checkout, 'storage/framework/desktop-dmg')
      const winDir = join(checkout, 'storage/framework/desktop-windows')
      const linuxDir = join(checkout, 'storage/framework/desktop-linux')
      mkdirSync(dmgDir, { recursive: true })
      mkdirSync(winDir, { recursive: true })
      mkdirSync(linuxDir, { recursive: true })

      const dmg = join(dmgDir, 'Postline-0.3.0-macos-arm64.dmg')
      const win = join(winDir, 'Postline-0.3.0-windows-x64.zip')
      const linux = join(linuxDir, 'Postline-0.3.0-linux-x64.tar.gz')
      writeFileSync(dmg, Buffer.from('mac-dmg-bytes'))
      writeFileSync(win, Buffer.from('win-zip-bytes'))
      writeFileSync(linux, Buffer.from('linux-tar-bytes'))

      const script = join(checkout, 'scripts/release-checksums.ts')
      const run = (...args: string[]) => Bun.spawnSync([process.execPath, '--no-env-file', script, ...args], {
        cwd: checkout,
        env: { ...env, DESKTOP_UPDATE_PRIVATE_KEY: privateKey },
      })

      expect(run('sign', dmg, win, linux).exitCode).toBe(0)
      const checksums = readFileSync(join(dmgDir, 'checksums.txt'), 'utf8').trim().split('\n')
      expect(checksums).toHaveLength(3)
      expect(checksums.map(line => line.split('  ')[1])).toEqual([
        'Postline-0.3.0-linux-x64.tar.gz',
        'Postline-0.3.0-macos-arm64.dmg',
        'Postline-0.3.0-windows-x64.zip',
      ])
      expect(run('verify', dmg).exitCode).toBe(0)
      expect(run('verify', dmg, win, linux).exitCode).toBe(0)

      writeFileSync(win, Buffer.from('tampered-win-bytes'))
      expect(run('verify', dmg, win, linux).exitCode).not.toBe(0)
    })
  })
})
