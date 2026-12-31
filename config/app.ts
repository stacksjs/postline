import type { AppConfig } from '@stacksjs/types'
import { canonical, LOCAL_HOST } from '~/config/domains'
import { env } from '@stacksjs/env'

/**
 * **Application Configuration**
 *
 * Core application metadata. Omitted keys inherit Stacks framework defaults.
 */
export default {
  name: env.APP_NAME ?? 'Postline',
  description: 'Compose once and publish to every network: queue, campaigns, analytics, listening and one inbox.',
  env: env.APP_ENV ?? 'local',
  /**
   * `APP_URL` is the dev host; deployed environments set it to the canonical
   * domain. The fallback resolves through config/domains.ts rather than being
   * spelled out, so `buddy domain:use` moves this too.
   */
  url: env.APP_URL ?? (env.APP_ENV === 'local' ? LOCAL_HOST : canonical),
  redirectUrls: [LOCAL_HOST, canonical, 'bsky.app'],
  debug: env.DEBUG ?? false,
  key: env.APP_KEY,

  // The server's own zone, or TZ. Schedules use the workspace zone set in
  // Settings; this is only the framework's default for its own clocks (#68).
  timezone: env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
} satisfies AppConfig
