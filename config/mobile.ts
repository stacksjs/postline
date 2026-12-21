import type { MobileConfig } from '@stacksjs/types'
import pkg from '../package.json'
import { urlTo } from './domains'

export default {
  ios: {
    appName: 'Postline',
    bundleId: 'org.stacksjs.postline',
    version: pkg.version,
    renderer: 'web',
    // Keep the fixed launch URL until craft-native ships supportsRemoteSiteSelection (#282, craft-native/craft#601).
    // Once published, switch to remoteSiteSelection targeting /api/postline/workspace/connection ({ product: 'postline', protocol: 1 }) -> /composer.
    url: urlTo('/composer'),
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
