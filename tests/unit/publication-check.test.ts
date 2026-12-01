import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { ciState } from '../../scripts/publication-check'

const root = join(import.meta.dir, '../..')
const workflow = Bun.YAML.parse(readFileSync(join(root, '.reviewos/workflows/release.yml'), 'utf8')) as {
  on: Record<string, unknown>
  jobs: { desktop: { reviewos: { secrets: string[] }, steps: Array<{ name: string, run?: string }> } }
}

function releaseStep(name: string): string {
  const shell = workflow.jobs.desktop.steps.find(step => step.name === name)?.run
  if (!shell) throw new Error('Missing release workflow step ' + name)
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
    writeFileSync(join(checkout, 'scripts/publication-check.ts'), "throw new Error('ReviewOS verdict fixture')\n")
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
  test('reads the latest ReviewOS verdict, which GitHub lists first', () => {
    expect(ciState([{ context: 'ReviewOS / CI', state: 'failure' }, { context: 'ReviewOS / CI', state: 'success' }])).toBe('failure')
    expect(ciState([{ context: 'ReviewOS / CI', state: 'success' }, { context: 'ReviewOS / CI', state: 'pending' }])).toBe('success')
    expect(ciState([{ context: 'something else', state: 'success' }])).toBe('missing')
    expect(ciState([])).toBe('missing')
  })

  test('buddy release runs it before bumping', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    expect(pkg.scripts['publication:check']).toBe('bun scripts/publication-check.ts')
  })

  test('release tags keep full CI in their own queue and publishing stays manual', () => {
    const ci = Bun.YAML.parse(readFileSync(join(root, '.reviewos/workflows/ci.yml'), 'utf8')) as {
      on: { push: { branches: string[], tags: string[] } }
      concurrency: { group: string, 'cancel-in-progress': string }
    }
    expect(ci.on.push).toEqual({ branches: ['main'], tags: ['v*'] })
    expect(ci.concurrency.group).toBe('ci-${{ github.ref }}')
    expect(ci.concurrency['cancel-in-progress']).toBe("${{ github.event_name == 'pull_request' }}")
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch'])
  })

  test('the workflow writes outputs only for a valid tag on the checked main revision', () => {
    releaseFixture(({ directory, checkout, env, git }) => {
      const output = join(directory, 'outputs')
      const revision = git('rev-parse', 'HEAD')
      const run = (tag: string, ref = 'refs/heads/main', sha = revision) => {
        writeFileSync(output, '')
        return Bun.spawnSync(['/bin/bash', '-c', releaseStep('Resolve tag and version')], {
          cwd: checkout,
          env: { ...env, TAG: tag, RELEASE_REF: ref, RELEASE_SHA: sha, GITHUB_OUTPUT: output },
        })
      }
      for (const tag of ['v1.0.0', 'v1.0.0-rc.1+mac']) {
        expect(run(tag).exitCode).toBe(0)
        expect(readFileSync(output, 'utf8')).toBe('tag=' + tag + '\nversion=' + tag.slice(1) + '\n')
      }
      for (const tag of ['1.0.0', 'v1', 'v01.0.0', 'v1.0.0-01', 'v1.0.0\nextra line', 'v1.0.0\n']) {
        expect(run(tag).exitCode).toBe(1)
        expect(readFileSync(output, 'utf8')).toBe('')
      }
      expect(run('v1.0.0', 'refs/heads/preview').exitCode).toBe(1)
      expect(readFileSync(output, 'utf8')).toBe('')
      expect(run('v1.0.0', 'refs/heads/main', '0'.repeat(40)).exitCode).toBe(1)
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
      git('clone', '--branch', 'main', '--depth=1', '--no-tags', 'file://' + checkout, shallow)
      expect(git('-C', shallow, 'rev-parse', '--is-shallow-repository')).toBe('true')
      const run = (tag: string) => Bun.spawnSync(['/bin/bash', '-c', releaseStep('Prepare the approved tag')], {
        cwd: shallow,
        env: { ...env, TAG: tag, RUNNER_TEMP: directory },
      })
      const worktree = join(directory, 'postline-release')
      expect(run('v0.1.0').exitCode).toBe(0)
      expect(git('-C', worktree, 'rev-parse', 'HEAD')).toBe(main)
      git('-C', shallow, 'worktree', 'remove', worktree)
      const rejected = run('v0.1.1')
      expect(rejected.exitCode).toBe(1)
      expect(rejected.stderr.toString()).toContain('must point to a commit on main')
      expect(existsSync(worktree)).toBe(false)
    })
  })

  test('publication rejects untracked source while allowing ignored build output', () => {
    releaseFixture(({ directory, checkout, env }) => {
      const preload = join(directory, 'ci-fixture.ts')
      writeFileSync(preload, "globalThis.fetch = async () => Response.json({ statuses: [{ context: 'ReviewOS / CI', state: 'success' }] })")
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

  test('the artifact command rejects a mismatched version or a tag missing on GitHub', () => {
    artifactFixture(({ output, runArtifact }) => {
      expect(runArtifact('v1.0.1')).toContain('must match package.json')
      expect(runArtifact()).toContain('Git ls-remote failed')
      expect(existsSync(output)).toBe(false)
    })
  })

  test('the artifact command checks ReviewOS after verifying an approved tag on main', () => {
    artifactFixture(({ git, output, runArtifact }) => {
      git('push', 'origin', 'refs/tags/v1.0.0')
      expect(runArtifact()).toContain('ReviewOS verdict fixture')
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

  test('the release requires both publication credentials before building', () => {
    const { reviewos, steps } = workflow.jobs.desktop
    expect(reviewos.secrets).toEqual(['GH_RELEASE_TOKEN', 'PANTRY_TOKEN'])
    const check = steps.findIndex(step => step.name === 'Check release secrets')
    expect(check).toBeGreaterThanOrEqual(0)
    expect(check).toBeLessThan(steps.findIndex(step => step.name === 'Build and verify the release artifacts'))
    const shell = releaseStep('Check release secrets')
    const run = (github: string, pantry: string) => Bun.spawnSync(['/bin/bash', '-c', shell], {
      env: { GH_RELEASE_TOKEN: github, PANTRY_TOKEN: pantry },
    })
    const absentGithub = run('', 'pantry-fixture')
    expect(absentGithub.exitCode).toBe(1)
    expect(absentGithub.stderr.toString()).toContain('GH_RELEASE_TOKEN')
    const absentPantry = run('github-fixture', '')
    expect(absentPantry.exitCode).toBe(1)
    expect(absentPantry.stderr.toString()).toContain('PANTRY_TOKEN')
    const ready = run('github-fixture', 'pantry-fixture')
    expect(ready.exitCode).toBe(0)
    expect(ready.stdout.toString() + ready.stderr.toString()).toBe('')
  })

  test('the release workflow publishes the DMG to the Pantry registry and GitHub via Pantry action', () => {
    const steps = workflow.jobs.desktop.steps as Array<{ name: string, uses?: string, with?: Record<string, string> }>
    const publish = steps.find(step => step.name === 'Publish to Pantry registry and GitHub release')
    expect(publish?.uses).toMatch(/^pantry-pm\/pantry\/packages\/action@[a-f0-9]{40}$/)
    expect(publish?.with?.release).toBe('true')
    expect(publish?.with?.token).toBe('${{ secrets.PANTRY_TOKEN }}')
    expect(publish?.with?.['release-token']).toBe('${{ secrets.GH_RELEASE_TOKEN }}')
    expect(publish?.with?.['release-pantry']).toBe('true')
    expect(publish?.with?.['release-pantry-domain']).toBe('github.com/stacksjs/postline')
    expect(publish?.with?.['release-pantry-artifact']).toBe('${{ steps.dmg.outputs.path }}')
    expect(publish?.with?.['release-files']).toContain('${{ steps.dmg.outputs.path }}')
  })
})
