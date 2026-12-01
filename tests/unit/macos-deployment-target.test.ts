import { expect, test } from 'bun:test'
import { verifyDeploymentTarget } from '../../scripts/macos-deployment-target'

function buildCommand(platform: string, version: string): string {
  return `Load command 1
      cmd LC_BUILD_VERSION
  cmdsize 24
 platform ${platform}
    minos ${version}
      sdk 27.2`
}

function verify(output: string): void {
  verifyDeploymentTarget('fixture', '13.0', [
    'printf', '%s\n', output,
  ])
}

test('accepts macOS build targets reported by vtool and otool', () => {
  expect(() => verify(buildCommand('MACOS', '13.0'))).not.toThrow()
  expect(() => verify(buildCommand('1', '12.6'))).not.toThrow()
})

test('rejects an iOS target even when its version is within the macOS minimum', () => {
  expect(() => verify(buildCommand('IOS', '13.0'))).toThrow('A macOS executable is required.')
  expect(() => verify(buildCommand('2', '13.0'))).toThrow('A macOS executable is required.')
})

test('checks every build target in a macOS archive', () => {
  const output = [buildCommand('1', '13'), buildCommand('1', '13.0.1')].join('\n')
  expect(() => verify(output)).toThrow('requires macOS 13.0.1')
  const mixed = [buildCommand('1', '13'), buildCommand('2', '13')].join('\n')
  expect(() => verify(mixed)).toThrow('A macOS executable is required.')
})

test('refuses a missing or malformed deployment target', () => {
  expect(() => verify('No build commands')).toThrow('Could not verify')
  expect(() => verify(buildCommand('MACOS', '13.0.0.1'))).toThrow('Could not verify')
})
