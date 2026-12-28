import type { MobileConfig } from '@stacksjs/types'
import pkg from '../package.json'

export default {
  ios: {
    appName: 'Postline',
    bundleId: 'org.stacksjs.postline',
    version: pkg.version,
    deploymentTarget: '17.0',
    renderer: 'web',
    remoteSiteSelection: {
      verificationPath: '/api/postline/workspace/connection',
      expectedJSON: { product: 'postline', protocol: 1 },
      startPath: '/composer',
    },
    appIcon: 'resources/assets/images/app-icon.png',
    appearance: 'system',
    backgroundColor: '#fafafa',
    backgroundColorDark: '#0a0a0b',
    tintColor: '#f0441e',
    splashMaxSeconds: 2,
    splash: {
      logo: 'public/favicon.svg',
      text: 'Postline',
      accent: '#f0441e',
      size: 96,
      shape: 'rounded',
    },
    deviceFamilies: ['iphone'],
  },
} satisfies MobileConfig
