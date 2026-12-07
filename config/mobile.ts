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
    deviceFamilies: ['iphone'],
  },
} satisfies MobileConfig
