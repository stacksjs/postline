# Installing the Mac app

The Mac app is Postline in one download: no server, no domain, no account to
create. The person at the Mac is the owner.

## What it needs

- A Mac with Apple silicon (M1 or newer). Intel builds are tracked in #205.
- macOS 13 (Ventura) or later for core Postline features in release builds
  from `0.2.0` onward (the earlier `0.1.1` build required macOS 15). The
  release build checks the deployment target of `Postline`, `Craft`, and `zav`
  automatically; physical macOS 13 installation verification is tracked in
  [#287](https://github.com/stacksjs/postline/issues/287).
- macOS 14 (Sonoma) or later if you also want to use the optional isolated
  [X browser session](./networks/x.md#browser-session-on-the-mac).

Public releases from `0.2.0` onward are signed with a Developer ID Application
certificate, notarized by Apple, and stapled so Gatekeeper accepts the download.
For a browser-based installation, follow [Running Postline on a server](./self-hosting.md).

## Install

1. Download the latest `Postline-<version>-macos-arm64.dmg` from
   [the download page](https://postline.theopentimes.org/download) or
   [GitHub releases](https://github.com/stacksjs/postline/releases/latest)
   (releases also include slim `Postline-<version>-windows-x64.zip` and
   `Postline-<version>-linux-x64.tar.gz` bundles, and Apple Silicon Mac builds
   are published to the Pantry registry under `github.com/stacksjs/postline`).
   `checksums.txt` and `checksums.txt.sig` on the release carry the signed
   SHA-256 digest for each desktop archive.
2. Open the disk image and drag **Postline** into **Applications**.
3. Open Postline from **Applications**. You can verify the signed checksum and
   disk image signature before opening it (with `checksums.txt` and
   `checksums.txt.sig` in the same folder as the DMG):
   `bun scripts/release-checksums.ts verify /path/to/Postline-<version>-macos-arm64.dmg`
   and `spctl --assess --type open --context context:primary-signature --verbose=2 /path/to/Postline-<version>-macos-arm64.dmg`.

The app opens on the composer. You can write and preview posts on the built-in
**Blog** channel right away, or connect social networks next under
**Settings > Channels**: [Connecting networks](./networks/index.md). To remove
a connected account later, click its disconnect (`×`) button on the channel card
and confirm in the prompt.

The bundled malware scanner (`zav`, compatible with ClamAV signatures) needs an
internet connection on its first launch to download malware definitions.
Postline can open the workspace during that download and accepts attachments
once the scanner is ready. Subsequent launches reuse the saved definitions and
update them in the background. Postline refuses attachments while the scanner is
unavailable.

## Where your data lives

The database, queued images, and blog posts are in
`~/Library/Application Support/Postline`. The login Keychain holds the key
that encrypts your connected account tokens, in-app OAuth app secrets saved in
**Settings > Channels > Your network apps**, and AI keys. The Mac app reads no
`.env` file. Open **Settings > About > Troubleshooting > Show in Finder** to
find `~/Library/Logs/Postline.log`.

Back up that folder and the matching Keychain entry to keep your workspace
and its sign-ins. You can also export the workspace from **Settings > Data**
and reconnect your accounts after import. [Back up or move a workspace](./workspace-data.md).

## Running in the background and macOS permissions

Closing the window keeps Postline running in the menu bar, so scheduled
posts still go out. The menu-bar item shows the next post, pauses and resumes
publishing, opens Postline at login, and quits it.

Open **Settings > Permissions** to review macOS notifications, Login Items
approval (**Open at login**), System Settings shortcuts, and **Show in Finder**
for `Postline.app`. Open **Settings > Notifications** to allow macOS alerts or
send a test notification.

## Updating and uninstalling

Open **Settings > About > Check for updates** to look for a signed update.
Postline saves a database snapshot before installing an in-app update. You can
also download a release and replace the app in Applications. Postline keeps
your data folder and makes a copy of the database before each migration.

To uninstall, quit Postline and remove it from Applications. To erase the
local workspace as well, follow [Back up or move a workspace](./workspace-data.md).
