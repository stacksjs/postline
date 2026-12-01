/**
 * Stacks runs `publication:check` before shipping. Website deployment requires
 * the checked commit's GitHub Actions CI verdict. Desktop and GitHub releases
 * also rerun the local checks before publishing an artifact or creating a tag (#234).
 *
 * Two things must hold:
 *
 * 1. The commit being released is on GitHub and GitHub Actions CI passed on it. A
 *    release is a commit CI has already judged; v0.1.0 was tagged on a red
 *    commit, reverted and tagged again.
 * 2. The checks CI runs pass here too, plus the compiled desktop check that
 *    the release builds: lint, the stx checks, the type check, the tests.
 *
 */
import { spawnSync } from 'node:child_process'
import process from 'node:process'

const REPOSITORY = 'stacksjs/postline'

interface GitHubVerdict {
  name?: string
  status?: string
  conclusion?: string | null
}

export interface GitHubWorkflowRun extends GitHubVerdict {
  id?: number
  run_number: number
  head_sha: string
  head_branch: string
}

function run(label: string, command: string, args: string[]): void {
  console.log(`\n▸ ${label}`)
  const result = spawnSync(command, args, { stdio: 'inherit', env: process.env })
  if (result.status !== 0)
    fail(`${label} failed.`)
}

function output(command: string, args: string[]): string {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if (result.status !== 0)
    fail(`\`${command} ${args.join(' ')}\` failed: ${(result.stderr || '').trim()}`)
  return String(result.stdout).trim()
}

function fail(message: string): never {
  console.error(`\n✗ Publication refused: ${message}`)
  process.exit(1)
}

function newestRun(runs: GitHubWorkflowRun[], sha: string, ref: string): GitHubWorkflowRun | undefined {
  return runs.filter(run => run.head_sha === sha && run.head_branch === ref)
    .sort((a, b) => b.run_number - a.run_number)[0]
}

function verdict(check: GitHubVerdict | undefined): string {
  if (!check) return 'missing'
  if (check.status !== 'completed') return 'pending'
  return check.conclusion === 'success' ? 'success' : 'failure'
}

export function ciState(runs: GitHubWorkflowRun[], sha: string): string {
  return verdict(newestRun(runs, sha, 'main'))
}

async function actionsApi<T>(path: string): Promise<T> {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || ''
  const headers: Record<string, string> = {
    'accept': 'application/vnd.github+json',
    'user-agent': 'postline-publication-check',
  }
  if (token) headers.authorization = `Bearer ${token}`
  const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/actions/${path}`, {
    headers,
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) fail(`GitHub could not return Actions status (HTTP ${response.status}).`)
  return await response.json() as T
}

async function mainCiState(sha: string): Promise<string> {
  const { workflow_runs: runs } = await actionsApi<{ workflow_runs?: GitHubWorkflowRun[] }>(
    `workflows/ci.yml/runs?branch=main&head_sha=${sha}&per_page=100`,
  )
  return ciState(runs ?? [], sha)
}

async function tagCiState(sha: string, tag: string): Promise<string> {
  const { workflow_runs: runs } = await actionsApi<{ workflow_runs?: GitHubWorkflowRun[] }>(
    `workflows/release.yml/runs?event=push&head_sha=${sha}&per_page=100`,
  )
  const run = newestRun(runs ?? [], sha, tag)
  // A manual release of an existing tag can use a verified main CI run if
  // GitHub Actions did not run the reusable checks on that tag's original push.
  if (!run) return mainCiState(sha)
  if (!run.id) return 'missing'
  const { jobs } = await actionsApi<{ jobs?: GitHubVerdict[] }>(`runs/${run.id}/jobs?filter=latest&per_page=100`)
  const ci = jobs?.find(job => job.name === 'CI / CI' || job.name === 'CI')
  return !ci && run.status !== 'completed' ? 'pending' : verdict(ci)
}

async function checkCi(sha: string, tag?: string): Promise<void> {
  const state = tag ? await tagCiState(sha, tag) : await mainCiState(sha)
  if (state !== 'success') fail(`GitHub Actions CI on ${sha.slice(0, 9)} is ${state}. Publish a commit CI passed.`)
  console.log(`▸ CI status: GitHub Actions CI passed on ${sha.slice(0, 9)}`)
}

if (import.meta.main) {
  const sha = output('git', ['rev-parse', 'HEAD'])
  const tag = process.argv[2] === '--tag-ci-only' ? process.argv[3] : undefined
  if (process.argv[2] === '--tag-ci-only' && !tag) fail('a tag is required for the tagged CI check.')
  const ciOnly = Boolean(tag) || process.env.STACKS_PUBLICATION_CHANNEL === 'web' || process.argv[2] === '--ci-only'

  if (output('git', ['status', '--porcelain', '--untracked-files=normal']))
    fail('the working tree has uncommitted changes. Release a commit, not a working tree.')

  if (!ciOnly) {
    output('git', ['fetch', '--quiet', 'origin'])
    if (!output('git', ['branch', '-r', '--contains', sha]))
      fail(`${sha.slice(0, 9)} is not on GitHub yet. Push it and let CI run first.`)
  }
  await checkCi(sha, tag)
  if (ciOnly) process.exit(0)

  run('Lint', 'bun', ['run', 'lint'])
  run('Lint stx templates', './buddy', ['lint', '--stx'])
  run('Type check', 'bun', ['run', 'typecheck:app'])
  run('Tests', './buddy', ['test'])
  run('Build the Mac app', 'bun', ['scripts/build-desktop-release.ts'])
  run('Desktop check', 'bun', ['scripts/desktop-check.ts'])

  console.log('\n✓ Release checks passed.')
}
