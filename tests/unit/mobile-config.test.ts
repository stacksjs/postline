import { describe, expect, test } from 'bun:test'
import { supportsRemoteSiteSelection } from 'craft-native/ios'
import {
  assertCraftSupportsRemoteSiteSelection,
  toCraftIosConfig,
  validateIosMobileConfig,
} from '@stacksjs/actions/build/ios-config'
import mobileConfig from '../../config/mobile'

describe('iOS mobile config (craft-native/craft#601)', () => {
  test('enables remoteSiteSelection targeting Postline workspace connection with supported craft-native', () => {
    expect(supportsRemoteSiteSelection).toBe(true)
    expect(() => validateIosMobileConfig(mobileConfig.ios)).not.toThrow()
    expect(() => assertCraftSupportsRemoteSiteSelection(mobileConfig.ios.remoteSiteSelection, supportsRemoteSiteSelection)).not.toThrow()

    const craft = toCraftIosConfig(mobileConfig.ios)
    expect(craft.devServerURL).toBeUndefined()
    expect(craft.iosVersion).toBe('17.0')
    expect(craft.remoteSiteSelection).toEqual({
      verificationPath: '/api/postline/workspace/connection',
      expectedJSON: { product: 'postline', protocol: 1 },
      startPath: '/composer',
    })
  })
})
