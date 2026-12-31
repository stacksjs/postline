import type { MobileConfig } from '@stacksjs/types'

/**
 * **Mobile**
 *
 * Omitted defaults (`appName`, `version`, `deploymentTarget`, `appIcon`,
 * `appearance`, `splash.accent`) are inferred by Stacks from `package.json`,
 * the conventional icon path, `remoteSiteSelection`, and `tintColor`.
 */
export default {
  ios: {
    bundleId: 'org.stacksjs.postline',
    remoteSiteSelection: {
      verificationPath: '/api/postline/workspace/connection',
      expectedJSON: { product: 'postline', protocol: 1 },
      startPath: '/composer',
    },
    backgroundColor: '#fafafa',
    backgroundColorDark: '#0a0a0b',
    tintColor: '#f0441e',
    splashMaxSeconds: 2,
    splash: {
      logo: 'public/favicon.svg',
      size: 96,
      shape: 'rounded',
    },
    deviceFamilies: ['iphone'],
  },
} satisfies MobileConfig
