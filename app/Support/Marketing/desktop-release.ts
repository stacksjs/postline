import { WEBVIEW_DEFAULTS } from '@stacksjs/desktop-build'
import desktop from '../../../config/desktop'
import { version } from '../../../package.json'

const releases = 'https://github.com/stacksjs/postline/releases'
// The published 0.1.1 disk image contains a webview with an independent
// macOS 15 minimum. New releases check every bundled binary before publication.
const legacyInstaller = version === '0.1.1'
const configuredMinimum = (desktop.webview.macos as { minimumSystemVersion?: string } | undefined)?.minimumSystemVersion
const minimum = legacyInstaller ? '15' : (configuredMinimum ?? WEBVIEW_DEFAULTS.minimumSystemVersion).replace(/\.0$/, '')

export const desktopRelease = {
  version,
  releases,
  download: `${releases}/download/v${version}/Postline-${version}-macos-arm64.dmg`,
  operatingSystem: `macOS ${minimum} or later`,
  legacyInstaller,
}
