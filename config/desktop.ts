import type { DesktopConfig } from '@stacksjs/types'
import process from 'node:process'
import { urlTo } from './domains'

export const RELEASE_UPDATE_PUBLIC_KEY = 'ed25519-public:MCowBQYDK2VwAyEA1IU_iC3XzydzrT8_VxIeWe8BCAzErUk9Psc5nbxK4gw'

/**
 * **Desktop**
 *
 * Postline as a desktop app that runs its own loopback agent and webview
 * window. Data, access tokens and uploaded media live in the user's local
 * application data folder (`~/Library/Application Support/Postline` on macOS).
 *
 * Omitted defaults (`icon`, `agent.entry`, `macos.minimumSystemVersion`) are
 * inferred by Stacks from the conventional project layout.
 */
export default {
  webview: {
    appName: 'Postline',
    appId: 'org.stacksjs.postline',
    urlSchemes: ['postline'],
    description: 'Write once, publish to every network.',
    // The holder named in LICENSE.md, so the app's About box and the licence agree.
    publisher: 'Open Web Foundation',
    homepage: 'https://github.com/stacksjs/postline',
    window: {
      width: 1400,
      height: 900,
      // The workspace layout draws its own sidebar to the top edge, with the
      // window buttons over it. A system titlebar above that is a second,
      // empty title row.
      titlebarHidden: true,
      frameAutosave: 'postline-main',
      // On macOS the app stays running when its window closes (#195), so the
      // local agent and scheduler keep publishing scheduled posts in the background.
      keepRunning: true,
      // Shared persistent storage across windows, menu-bar tray, and native
      // window material while the STX toolbar draws workspace navigation.
      arguments: ['--persistent-storage', '--system-tray', '--web-window-material', '--no-web-chrome-controls'],
    },
    agent: {
      runtime: 'home',
      prepare: 'app/Desktop/Prepare.ts',
      publicPaths: [
        '/blog',
        '/blog/',
        '/api/postline/blog/media',
        '/api/postline/composer/preview',
        '/api/postline/desktop-network-consent/launch',
        '/api/postline/twitter/callback',
        '/api/postline/linkedin/callback',
        '/api/postline/instagram/callback',
        '/api/postline/threads/callback',
        '/api/postline/reddit/callback',
      ],
      database: { filename: 'postline.sqlite' },
      config: true,
      appRoutes: true,
      views: 'resources/views',
      // The window opens on the workspace. `/` is the marketing site, which
      // is drawn for a browser and has no business inside the app.
      startPath: '/composer',
    },
    updates: {
      feedUrl: urlTo('/api/updates'),
      publicKeys: { main: RELEASE_UPDATE_PUBLIC_KEY },
      disk: process.env.POSTLINE_UPDATES_BUCKET ? 's3' : 'local',
    },
    appStore: {
      // The Apple Developer team, not a secret: it is in every signed bundle.
      teamId: '3JJRNQW6B7',
      // The App Store Connect record's. The direct build keeps `appId`, so the
      // installed copies keep updating from the feed.
      bundleId: 'com.stacksjs.postline',
      testflightGroups: ['Internal Testers'],
      testers: ['chris@stacksjs.com', 'chrisbreuer93@gmail.com'],
    },
    macos: {
      category: 'public.app-category.social-networking',
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        NSHumanReadableCopyright: 'Postline. MIT licensed.',
      },
    },
  },
} satisfies DesktopConfig
