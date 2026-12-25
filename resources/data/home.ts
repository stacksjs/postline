import type { DiffLine } from './highlight'
import { desktopRelease } from '../../app/Support/Marketing/desktop-release'

export interface HeroAgentEvent {
  kind: 'prompt' | 'tool' | 'result' | 'diff' | 'pass' | 'note'
  delayMs: number
  text?: string
  label?: string
  detail?: string
  diff?: DiffLine[]
}

export interface HeroTerminalLine {
  kind: 'cmd' | 'ready' | 'url' | 'hmr' | 'ok' | 'dim'
  prefix?: string
  text: string
  delayMs: number
}

export interface HeroPhoneEvent {
  kind: 'prompt' | 'diff-mini' | 'pass' | 'live'
  label?: string
  detail: string
  delayMs: number
}

export interface WorkflowCardData {
  id: string
  title: string
  body: string
  command: string
  visual: 'local' | 'cli' | 'docker'
}

export interface DxStepData {
  id: string
  title: string
  command: string
  paneTitle: string
  lines: Array<{ kind: 'cmd' | 'ok' | 'tree' | 'diff-add' | 'info' | 'dim', text: string, meta?: string }>
}

export interface CorePillarData {
  icon: string
  title: string
  text: string
}

export interface CodeExampleTab {
  id: string
  label: string
  file: string
  code: string
}

export interface TargetModeData {
  id: string
  icon: string
  name: string
  note: string
  command: string
  buildCommand: string
  surfaceTitle: string
  surfaceBadge: string
  surfaceOutput: string
}

export interface HomeFaq {
  q: string
  a: string
  linkLabel?: string
  linkUrl?: string
  native?: boolean
}

export const supportedNetworks = [
  { name: 'Bluesky', icon: 'i-simple-icons-bluesky' },
  { name: 'X', icon: 'i-simple-icons-x' },
  { name: 'LinkedIn', icon: 'i-simple-icons-linkedin' },
  { name: 'Instagram', icon: 'i-simple-icons-instagram' },
  { name: 'Threads', icon: 'i-simple-icons-threads' },
  { name: 'Mastodon', icon: 'i-simple-icons-mastodon' },
  { name: 'Reddit', icon: 'i-simple-icons-reddit' },
  { name: 'The Open Times', icon: 'i-hugeicons-news' },
] as const

export const heroScene = {
  workspace: 'postline',
  branch: 'main',
  tabs: [
    { icon: 'i-hugeicons-edit-02', label: 'Composer', active: true },
    { icon: 'i-hugeicons-calendar-03', label: 'Queue', active: false },
    { icon: 'i-hugeicons-computer-terminal-01', label: 'CLI', active: false },
  ],
  agentEvents: [
    {
      kind: 'prompt',
      delayMs: 80,
      text: 'bun run postline create --key v03',
    },
    {
      kind: 'tool',
      delayMs: 680,
      label: 'CheckLimits',
      detail: '6 of 8 selected',
    },
    {
      kind: 'result',
      delayMs: 980,
      detail: 'X 242/280 · Bluesky 278/300 · OT',
    },
    {
      kind: 'diff',
      delayMs: 1260,
      diff: [
        { line: 12, kind: 'ctx', code: 'const targets = ["bluesky", "x",' },
        { line: 13, kind: 'del', code: '  "mastodon", "linkedin"]' },
        { line: 14, kind: 'add', code: '  "mastodon", "reddit", "opentimes"]' },
        { line: 15, kind: 'add', code: 'await crosspost.publish(draft, targets)' },
      ],
    },
    {
      kind: 'pass',
      delayMs: 1860,
      detail: '6/6 channels confirmed · 0 failed',
    },
    {
      kind: 'note',
      delayMs: 2240,
      detail: 'Receipts saved to postline.sqlite',
    },
  ] satisfies HeroAgentEvent[],
  devPane: [
    { kind: 'cmd', prefix: '$', text: './buddy schedule:run', delayMs: 260 },
    { kind: 'ready', prefix: 'OK', text: 'Scheduler live · 5m scan', delayMs: 740 },
    { kind: 'hmr', prefix: 'PUB', text: 'bsky.app/post/3k9m 200', delayMs: 1480 },
    { kind: 'url', prefix: 'PUB', text: 'theopentimes.org/p/v03', delayMs: 1960 },
    { kind: 'ok', prefix: 'SYNC', text: 'Metrics & inbox refreshed', delayMs: 2480 },
  ] satisfies HeroTerminalLine[],
  deployPane: [
    { kind: 'cmd', prefix: '$', text: 'sqlite3 postline.sqlite', delayMs: 560 },
    { kind: 'ok', text: 'Tokens sealed (enc:v1)', delayMs: 1340 },
    { kind: 'ok', text: 'Zero vendor keys held', delayMs: 2040 },
    { kind: 'url', prefix: 'URL', text: 'localhost:3000/composer', delayMs: 2620 },
  ] satisfies HeroTerminalLine[],
  phoneEvents: [
    { kind: 'prompt', label: 'Draft', detail: 'Release 0.3 queued for 6 channels', delayMs: 420 },
    { kind: 'diff-mini', label: 'Variants', detail: '+ Reddit r/bun + Open Times article', delayMs: 1180 },
    { kind: 'pass', label: 'Published', detail: '6/6 confirmed · receipts recorded', delayMs: 1920 },
    { kind: 'live', label: 'Analytics', detail: '42 likes · 11 reposts · 6 replies', delayMs: 2560 },
  ] satisfies HeroPhoneEvent[],
}

export const codeExampleTabs: CodeExampleTab[] = [
  {
    id: 'code-tab-0',
    label: 'Publish',
    file: 'app/Services/Social/CrosspostService.ts',
    code: `// Fan one draft out to every channel
const targets = [
  'bluesky', 'twitter', 'mastodon',
  'linkedin', 'reddit', 'opentimes',
]
const out = await crosspost.publish(
  draft.body,
  targets,
  {
    title: draft.title,
    variants: { twitter: shortHook },
    media: attachments,
  },
)
// Siblings never block each other
return out.results`,
  },
  {
    id: 'code-tab-1',
    label: 'Variants',
    file: 'app/Support/Social/count-text.ts',
    code: `// Count each network with real rules
const counts = providers.map(name => ({
  provider: name,
  used: countText(name, textFor(name)),
  limit: limitFor(name),
}))
// X: 280, Bluesky: 300, Mastodon: 500

// Chain replies where supported
const thread = splitThread(draft.body, {
  preserveUrls: true,
})`,
  },
  {
    id: 'code-tab-2',
    label: 'CLI',
    file: 'scripts/postline.ts',
    code: `# Schedule from CI or a shell script
bun run postline create \\
  --key v03-release \\
  --provider bluesky \\
  --provider mastodon \\
  --text "Postline 0.3 is live." \\
  --at "2027-01-20T09:00:00Z"

# Scoped token stays on your machine
export POSTLINE_URL="https://social.app"`,
  },
  {
    id: 'code-tab-3',
    label: 'Queue',
    file: 'app/Jobs/PublishScheduledPosts.ts',
    code: `// Runs every minute via scheduler
const due = await queue.claimDue(now())

for (const post of due) {
  const res = await publishQueued(post)
  if (res.retryable)
    await queue.retry(post.id, res.after)
  else
    await queue.settle(post.id, res)
}`,
  },
  {
    id: 'code-tab-4',
    label: 'Vault',
    file: 'app/Support/Social/token-vault.ts',
    code: `// Seal OAuth tokens with your APP_KEY
const sealed = sealToken(oauth.token)
// => "enc:v1:..."

await db.updateTable('social_identities')
  .set({ access_token: sealed })
  .where('id', '=', identity.id)
  .execute()`,
  },
]

export const homeStats = [
  { value: '8', label: 'Channels from one composer: social feeds, Reddit, and long-form articles.' },
  { value: '0', label: 'Vendor servers holding copies of your OAuth tokens or app passwords.' },
  { value: '1', label: 'SQLite database file for posts, receipts, analytics, inbox, and exports.' },
  { value: 'MIT', label: 'Open source end to end. Audit every API call before you connect an account.' },
] as const

export const targetModes: TargetModeData[] = [
  {
    id: 'target-mac',
    icon: 'i-hugeicons-apple',
    name: 'Mac app',
    note: `Native Apple silicon desktop app for ${desktopRelease.operatingSystem}. Keeps your workspace key in macOS Keychain and runs the local scheduler automatically.`,
    command: 'open -a /Applications/Postline.app',
    buildCommand: 'bun scripts/build-desktop-release.ts',
    surfaceTitle: 'Postline.app',
    surfaceBadge: desktopRelease.operatingSystem,
    surfaceOutput: 'Keychain-sealed workspace + menu bar status',
  },
  {
    id: 'target-server',
    icon: 'i-hugeicons-server-stack-01',
    name: 'Self-hosted',
    note: 'Run on any small Linux server or Docker host so scheduled posts, keyword listening, and engagement sync keep running while your laptop is shut.',
    command: 'docker compose -f cloud/compose.yml up --build --detach',
    buildCommand: './buddy serve && ./buddy schedule:run',
    surfaceTitle: 'social.yourdomain.com',
    surfaceBadge: 'Bun + SQLite',
    surfaceOutput: 'Web app, API, and scheduler in one stack',
  },
  {
    id: 'target-iphone',
    icon: 'i-hugeicons-smart-phone-01',
    name: 'iPhone',
    note: 'Build the native Craft iOS companion from source in Xcode and connect it directly to your self-hosted or local Postline workspace.',
    command: 'open docs/install-iphone.md',
    buildCommand: './buddy dev --browser --with-localhost',
    surfaceTitle: 'Postline iPhone',
    surfaceBadge: 'Craft iOS',
    surfaceOutput: 'Draft, check the queue, and answer replies',
  },
  {
    id: 'target-cli',
    icon: 'i-hugeicons-computer-terminal-01',
    name: 'CLI & API',
    note: 'Create drafts, attach media, and schedule posts from GitHub Actions, release scripts, or local automation using a scoped Postline API token.',
    command: 'bun run postline create --key v04 --provider bluesky --text "Shipping v0.4"',
    buildCommand: './buddy postline:token:create "Release scripts" --days 30',
    surfaceTitle: 'postline CLI',
    surfaceBadge: 'Scoped API',
    surfaceOutput: 'Scriptable drafts, schedules, and release posts',
  },
  {
    id: 'target-opentimes',
    icon: 'i-hugeicons-news',
    name: 'The Open Times',
    note: 'Connect one or more Open Times publications with an API token, publish rich articles with typography and images, and crosspost announcements together.',
    command: 'POST /api/v1/posts (Bearer ot_...)',
    buildCommand: 'POST /api/postline/blog/sync',
    surfaceTitle: 'theopentimes.org',
    surfaceBadge: 'Multi-publication',
    surfaceOutput: 'Long-form publishing + 1:1 edit and unpublish sync',
  },
]

export const workflowHighlights: WorkflowCardData[] = [
  {
    id: 'wf-local',
    title: 'Run locally in two minutes.',
    body: 'Bootstrap Bun, SQLite, and migrations in one command, then open Composer on localhost.',
    command: './bootstrap && ./buddy dev',
    visual: 'local',
  },
  {
    id: 'wf-cli',
    title: 'Trigger posts from release scripts.',
    body: 'Queue changelogs and announcements from CI or your shell with a scoped API token.',
    command: 'bun run postline create --key v03 --provider bluesky --provider mastodon',
    visual: 'cli',
  },
  {
    id: 'wf-docker',
    title: 'Self-host so the queue never sleeps.',
    body: 'Ship web, API, and the minute-by-minute scheduler together on your own server.',
    command: 'docker compose -f cloud/compose.yml up --build --detach',
    visual: 'docker',
  },
]

export const dxPrimitives: DxStepData[] = [
  {
    id: 'dx-bootstrap',
    title: 'Bootstrap a clean workspace with your own key',
    command: './bootstrap',
    paneTitle: 'Workspace setup',
    lines: [
      { kind: 'cmd', text: './bootstrap' },
      { kind: 'ok', text: 'Bun 1.3+ and SQLite 3.47+ verified' },
      { kind: 'tree', text: '.env', meta: 'APP_KEY generated locally' },
      { kind: 'ok', text: 'Applied SQLite workspace migrations' },
      { kind: 'info', text: 'Ready: open /setup to create the owner account' },
    ],
  },
  {
    id: 'dx-connect',
    title: 'Connect social channels and Open Times publications',
    command: 'APP_URL=localhost ./buddy dev --browser --with-localhost',
    paneTitle: 'Settings > Channels',
    lines: [
      { kind: 'cmd', text: 'APP_URL=localhost ./buddy dev --browser --with-localhost' },
      { kind: 'ok', text: 'Bluesky connected (app password sealed)' },
      { kind: 'ok', text: 'Mastodon, Reddit, and LinkedIn OAuth active' },
      { kind: 'ok', text: 'The Open Times publication verified via API token' },
      { kind: 'dim', text: 'All tokens stored encrypted in postline.sqlite' },
    ],
  },
  {
    id: 'dx-crosspost',
    title: 'Write once with per-network variants and threads',
    command: 'bun run postline create --key v03 --provider bluesky --provider mastodon --text "v0.3 is live"',
    paneTitle: 'Crosspost engine',
    lines: [
      { kind: 'cmd', text: 'bun run postline create --key v03 --provider bluesky --provider mastodon --text "v0.3 is live"' },
      { kind: 'diff-add', text: '+ X variant trimmed to 242 / 280 chars' },
      { kind: 'ok', text: 'Draft queued with idempotency key v03' },
      { kind: 'tree', text: 'post_targets', meta: 'per-channel URLs + receipts recorded' },
    ],
  },
  {
    id: 'dx-schedule',
    title: 'Run campaigns, posting slots, and recurring posts',
    command: './buddy schedule:run',
    paneTitle: 'Scheduler & Campaigns',
    lines: [
      { kind: 'cmd', text: './buddy schedule:run' },
      { kind: 'ok', text: 'PublishScheduledPosts checked (every minute)' },
      { kind: 'ok', text: 'ScanKeywordMonitors active (every 5 minutes)' },
      { kind: 'ok', text: 'SyncEngagementMetrics refreshed Bluesky, Mastodon, Reddit' },
      { kind: 'dim', text: 'Transient 5xx and 429 failures retry up to 5 times' },
    ],
  },
  {
    id: 'dx-cleanup',
    title: 'Preview and run daily retention or bulk cleanup',
    command: 'curl -s localhost:3008/api/postline/purge/preview?older_than_days=30',
    paneTitle: 'Automatic & Manual Cleanup',
    lines: [
      { kind: 'cmd', text: 'curl -s localhost:3008/api/postline/purge/preview?older_than_days=30' },
      { kind: 'info', text: 'Dry run: 18 posts matched across Bluesky, X, Mastodon, Reddit' },
      { kind: 'diff-add', text: '+ Confirmation phrase required before any delete executes' },
      { kind: 'ok', text: 'Audit row written to purge_runs · 0 deleted in preview' },
    ],
  },
  {
    id: 'dx-archive',
    title: 'Back up or migrate your whole workspace in one file',
    command: 'curl -s localhost:3008/api/postline/settings/export',
    paneTitle: 'Portable SQLite workspace',
    lines: [
      { kind: 'cmd', text: 'curl -s localhost:3008/api/postline/settings/export' },
      { kind: 'tree', text: 'postline-workspace.json', meta: 'posts, drafts, campaigns, metrics' },
      { kind: 'ok', text: 'Sign-in tokens never leave the machine during export' },
      { kind: 'ok', text: 'Import on another Mac or server in Settings > Data' },
    ],
  },
]

export const corePillars: CorePillarData[] = [
  { icon: 'i-hugeicons-key-01', title: 'Local token vault', text: 'Every OAuth secret is encrypted with your own key, never held by a third party.' },
  { icon: 'i-hugeicons-database-02', title: 'SQLite history', text: 'Posts, receipts, and analytics stay readable in one file you can query or back up.' },
  { icon: 'i-hugeicons-text-align-left', title: 'Per-network limits', text: 'Live counters and variants adapt one draft to every network without duplication.' },
  { icon: 'i-hugeicons-refresh', title: 'Smart retries', text: 'Rate limits and brief outages retry automatically up to five times with full logs.' },
  { icon: 'i-hugeicons-message-01', title: 'Unified inbox', text: 'Read and reply to direct messages from Bluesky, Mastodon, and opt-in X API.' },
  { icon: 'i-hugeicons-radar-02', title: 'Keyword radar', text: 'Watch up to twenty keywords per rule across Bluesky, X, and Mastodon every five minutes.' },
  { icon: 'i-hugeicons-delete-02', title: 'Previewed cleanup', text: 'See exact counts and sample posts before daily retention or bulk cleanup runs.' },
  { icon: 'i-hugeicons-source-code', title: 'MIT open source', text: 'Inspect every network request, fork what you need, and run with zero account caps.' },
]

export const longTailCapabilities = [
  { icon: 'i-hugeicons-share-08', label: 'Multi-account per network' },
  { icon: 'i-hugeicons-message-multiple-01', label: 'Chained threads' },
  { icon: 'i-hugeicons-image-02', label: 'Images & alt text' },
  { icon: 'i-hugeicons-comment-01', label: 'First comments' },
  { icon: 'i-hugeicons-rss', label: 'RSS & Atom draft feeds' },
  { icon: 'i-hugeicons-clock-01', label: 'Weekly posting slots' },
  { icon: 'i-hugeicons-repeat', label: 'Recurring posts' },
  { icon: 'i-hugeicons-link-square-01', label: 'Tracked short links' },
  { icon: 'i-hugeicons-news', label: 'Long-form Blog & Open Times' },
  { icon: 'i-hugeicons-tag-01', label: 'Reddit subreddits & flairs' },
  { icon: 'i-hugeicons-text-font', label: 'Rich text & Markdown' },
  { icon: 'i-hugeicons-shield-key', label: 'Passkeys & 2FA' },
  { icon: 'i-hugeicons-translate', label: 'English & Spanish UI' },
  { icon: 'i-hugeicons-file-import', label: 'CSV & JSON blog import' },
  { icon: 'i-hugeicons-archive-02', label: 'Workspace export & import' },
  { icon: 'i-hugeicons-computer-terminal-01', label: 'Scoped CLI & REST API' },
  { icon: 'i-hugeicons-sparkles', label: 'OpenAI, Anthropic & Ollama' },
  { icon: 'i-hugeicons-menu-square', label: 'macOS menu bar status' },
] as const

export const ownershipTargets = [
  { icon: 'i-hugeicons-apple', label: 'Apple silicon Mac' },
  { icon: 'i-hugeicons-server-stack-01', label: 'Docker Compose' },
  { icon: 'i-hugeicons-cloud', label: 'Any Linux VPS' },
  { icon: 'i-hugeicons-database-02', label: 'Bun + SQLite' },
] as const

export const ownershipGuarantees = [
  { name: 'Encrypted credentials', detail: 'enc:v1 sealed with APP_KEY' },
  { name: 'macOS Keychain', detail: 'Zero plaintext key file on Mac' },
  { name: 'Portable history', detail: 'Export workspace in one JSON' },
  { name: 'Zero vendor lock-in', detail: 'MIT licensed end to end' },
  { name: 'Temp image relay', detail: 'Opt-in links for IG & Threads' },
  { name: 'Audit logs', detail: 'Every delivery & purge tracked' },
] as const

export const homeFaqs: HomeFaq[] = [
  {
    q: 'Is Postline free?',
    a: 'Yes. Postline is MIT licensed and free to run yourself, with no limit on accounts or posts. A hosted plan is in development. Leave your address below to hear when it opens.',
  },
  {
    q: 'Which networks does it publish to?',
    a: 'Bluesky, X, LinkedIn, Instagram, Threads, Mastodon, Reddit, and The Open Times, plus long-form posts to your built-in local blog. You can connect several accounts or publications on the same channel.',
    linkLabel: 'See every network guide',
    linkUrl: '/docs/networks/',
    native: true,
  },
  {
    q: 'Where are my access tokens kept?',
    a: 'In your own SQLite database, encrypted with a key your instance generates (and stored in macOS Keychain in the Mac app). Postline has no service in the middle, so nobody else holds a copy.',
    linkLabel: 'Read how keys are stored',
    linkUrl: '/features/own-your-keys',
  },
  {
    q: 'Do I need a server?',
    a: `The current desktop download requires an Apple silicon Mac with ${desktopRelease.operatingSystem}. For overnight publishing or access from another device, self-host Postline on an always-on server and use it in your browser. On a Mac, switch on temporary image links in Settings so Instagram and Threads can fetch your images.`,
    linkLabel: 'Self-hosting guide',
    linkUrl: '/docs/self-hosting',
    native: true,
  },
  {
    q: 'What does X charge?',
    a: 'X charges for API calls. Postline adds no fee. On macOS 14 or later, the optional X browser session uses your own sign-in for listening imports and visible engagement counts.',
    linkLabel: 'X connection guide',
    linkUrl: '/docs/networks/x',
    native: true,
  },
]
