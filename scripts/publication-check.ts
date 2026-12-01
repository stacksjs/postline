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

export interface GitHubCheckRun {
  name?: string
  status?: string
  conclusion?: string | null
  completed_at?: string | null
  started_at?: string | null
  id?: number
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

function isCanonicalCiCheck(name: string | undefined): boolean {
  return name === 'CI' || name === 'CI / CI'
}

function checkRunTimestamp(check: GitHubCheckRun): number {
  const raw = check.completed_at || check.started_at
  if (raw) {
    const parsed = Date.parse(raw)
    if (Number.isFinite(parsed)) return parsed
  }
  return check.id ?? 0
}

/** The latest GitHub Actions CI verdict for a commit: 'success', 'failure', 'pending', or 'missing'. */
export function ciState(checkRuns: GitHubCheckRun[]): string {
  const ours = checkRuns.filter(check => isCanonicalCiCheck(check.name))
  if (!ours.length) return 'missing'
  // Prefer the newest run when multiple CI attempts exist on the same commit.
  const latest = [...ours].sort((a, b) => checkRunTimestamp(b) - checkRunTimestamp(a) || (b.id ?? 0) - (a.id ?? 0))[0]!
  if (latest.status !== 'completed') return 'pending'
  if (latest.conclusion === 'success') return 'success'
  return 'failure'
}

async function checkCi(sha: string): Promise<void> {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || ''
  const headers: Record<string, string> = {
    'accept': 'application/vnd.github+json',
    'user-agent': 'postline-publication-check',
  }
  if (token) headers.authorization = `Bearer ${token}`
  const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/commits/${sha}/check-runs?per_page=100`, {
    headers,
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) fail(`GitHub could not return the check runs for ${sha.slice(0, 9)} (HTTP ${response.status}).`)
  const data = await response.json() as { check_runs?: GitHubCheckRun[] }
  const state = ciState(data.check_runs ?? [])
  if (state !== 'success') fail(`GitHub Actions CI on ${sha.slice(0, 9)} is ${state}. Publish a commit CI passed.`)
  console.log(`▸ CI status: GitHub Actions CI passed on ${sha.slice(0, 9)}`)
}

if (import.meta.main) {
  const sha = output('git', ['rev-parse', 'HEAD'])
  const ciOnly = process.env.STACKS_PUBLICATION_CHANNEL === 'web' || process.argv[2] === '--ci-only'

  if (output('git', ['status', '--porcelain', '--untracked-files=normal']))
    fail('the working tree has uncommitted changes. Release a commit, not a working tree.')

  if (!ciOnly) {
    output('git', ['fetch', '--quiet', 'origin'])
    if (!output('git', ['branch', '-r', '--contains', sha]))
      fail(`${sha.slice(0, 9)} is not on GitHub yet. Push it and let CI run first.`)
  }
  await checkCi(sha)
  if (ciOnly) process.exit(0)

  run('Lint', 'bun', ['run', 'lint'])
  run('Lint stx templates', './buddy', ['lint', '--stx'])
  run('Type check', 'bun', ['run', 'typecheck:app'])
  run('Tests', './buddy', ['test'])
  run('Build the Mac app', 'bun', ['scripts/build-desktop-release.ts'])
  run('Desktop check', 'bun', ['scripts/desktop-check.ts'])

  console.log('\n✓ Release checks passed.')
}
