import { expect, test } from 'bun:test'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { verifyAppDeploymentTarget, verifyDeploymentTarget, verifyLinkedLibraries } from '../../scripts/macos-deployment-target'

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

test('accepts Apple system libraries and rejects Homebrew or local non-system dependencies (#287)', () => {
  const ok = `fixture:
\t/System/Library/Frameworks/WebKit.framework/Versions/A/WebKit (compatibility version 1.0.0, current version 624.2.5)
\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1359.0.0)
\t@rpath/libhelper.dylib (compatibility version 1.0.0, current version 1.0.0)`
  expect(() => verifyLinkedLibraries('fixture', ['printf', '%s\n', ok])).not.toThrow()

  const bad = `fixture:
\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1359.0.0)
\t/opt/homebrew/opt/openssl/lib/libcrypto.3.dylib (compatibility version 3.0.0, current version 3.0.0)`
  expect(() => verifyLinkedLibraries('fixture', ['printf', '%s\n', bad])).toThrow('links non-system library /opt/homebrew/opt/openssl/lib/libcrypto.3.dylib')
})

test.skipIf(process.platform !== 'darwin')('checks the declared minimum against the launcher and the bundled WebView', () => {
  const app = mkdtempSync(join(tmpdir(), 'postline-deployment-target-'))
  try {
    const binaries = join(app, 'Contents', 'MacOS')
    mkdirSync(binaries, { recursive: true })
    writeFileSync(join(app, 'Contents', 'Info.plist'), `<plist version="1.0"><dict>
      <key>LSMinimumSystemVersion</key><string>13.0</string>
    </dict></plist>`)
    const source = join(app, 'main.c')
    writeFileSync(source, 'int main(void) { return 0; }')
    const compile = (target: string) => {
      const executable = join(app, target)
      const result = Bun.spawnSync(['/usr/bin/xcrun', '--sdk', 'macosx', 'clang', '-target', target, source, '-o', executable])
      if (result.exitCode !== 0) throw new Error(result.stderr.toString())
      return executable
    }

    const supported = compile('arm64-apple-macos13.0')
    const newer = compile('arm64-apple-macos15.0')
    const launcher = join(binaries, 'Postline')
    const runtime = join(binaries, 'craft-runtime')
    copyFileSync(supported, launcher)
    copyFileSync(newer, runtime)
    expect(() => verifyAppDeploymentTarget(app)).toThrow('craft-runtime requires macOS 15.0')
    copyFileSync(supported, runtime)
    expect(() => verifyAppDeploymentTarget(app)).not.toThrow()

    // Bundled helpers under Contents/Helpers must also meet LSMinimumSystemVersion (#287).
    const helpers = join(app, 'Contents', 'Helpers')
    mkdirSync(helpers, { recursive: true })
    const helper = join(helpers, 'zav')
    copyFileSync(newer, helper)
    expect(() => verifyAppDeploymentTarget(app)).toThrow('zav requires macOS 15.0')
    copyFileSync(supported, helper)
    expect(() => verifyAppDeploymentTarget(app)).not.toThrow()

    copyFileSync(newer, launcher)
    expect(() => verifyAppDeploymentTarget(app)).toThrow('Postline requires macOS 15.0')
  }
  finally {
    rmSync(app, { recursive: true, force: true })
  }
}, 30_000)
