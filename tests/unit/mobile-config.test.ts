import { resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { supportsRemoteSiteSelection } from 'craft-native/ios'
import {
  assertCraftSupportsRemoteSiteSelection,
  toCraftIosConfig,
  validateIosMobileConfig,
} from '@stacksjs/actions/build/ios-config'
import { probeMobileProjectDefaults } from '@stacksjs/actions/build/mobile-project-defaults'
import { mobileSplashOptions } from '@stacksjs/image'
import { resolveIosMobileConfig } from '@stacksjs/mobile'
import mobileConfig from '../../config/mobile'
import pkg from '../../package.json'

const root = resolve(import.meta.dir, '../..')

describe('iOS mobile config (craft-native/craft#601)', () => {
  test('infers Stacks project defaults and enables remoteSiteSelection with valid splash options', () => {
    expect(supportsRemoteSiteSelection).toBe(true)
    const resolved = resolveIosMobileConfig(mobileConfig, {
      env: {},
      inferred: probeMobileProjectDefaults(root),
    })

    expect(resolved.appName).toBe('Postline')
    expect(resolved.bundleId).toBe('org.stacksjs.postline')
    expect(resolved.version).toBe(pkg.version)
    expect(resolved.deploymentTarget).toBe('17.0')
    expect(resolved.appIcon).toBe('resources/assets/images/app-icon.png')
    expect(resolved.appearance).toBe('system')

    expect(() => validateIosMobileConfig(resolved)).not.toThrow()
    expect(() => assertCraftSupportsRemoteSiteSelection(resolved.remoteSiteSelection, supportsRemoteSiteSelection)).not.toThrow()

    const craft = toCraftIosConfig(resolved)
    expect(craft.devServerURL).toBeUndefined()
    expect(craft.iosVersion).toBe('17.0')
    expect(craft.remoteSiteSelection).toEqual({
      verificationPath: '/api/postline/workspace/connection',
      expectedJSON: { product: 'postline', protocol: 1 },
      startPath: '/composer',
    })

    const splash = mobileSplashOptions({
      platform: 'ios',
      splash: resolved.splash,
      appIcon: resolved.appIcon,
      backgroundColor: resolved.backgroundColor,
      backgroundColorDark: resolved.backgroundColorDark,
      tintColor: resolved.tintColor,
    }, root)
    expect(splash).toMatchObject({
      accent: '#f0441e',
      size: 96,
      shape: 'rounded',
      light: { background: '#fafafa' },
      dark: { background: '#0a0a0b' },
    })
  })
})
