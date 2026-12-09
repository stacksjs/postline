# Changelog

[Compare changes](https://github.com/stacksjs/postline/compare/v0.3.2...v0.3.3)

## ⚡ Performance Improvements

- **desktop**: adopt Craft 0.0.589 webview profile for Linux and Windows ([b082eb1](https://github.com/stacksjs/postline/commit/b082eb1)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/postline/compare/v0.3.1...v0.3.2)

## ⚡ Performance Improvements

- **desktop**: replace ClamAV with slim multi-call zav v0.5.4 scanner ([2bb286a](https://github.com/stacksjs/postline/commit/2bb286a)) _(by Chris)_
- **desktop**: update ts-rate-limiter and clarity and prune ts-qr-codes ([668bba4](https://github.com/stacksjs/postline/commit/668bba4)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/postline/compare/v0.3.0...v0.3.1)

## 🐛 Bug Fixes

- **release**: use pwd instead of GITHUB_WORKSPACE in feed worktree reuse ([2eb6587](https://github.com/stacksjs/postline/commit/2eb6587)) _(by Chris)_
- **blog**: prevent untitled preview duplication and strip markdown ([7dab39c](https://github.com/stacksjs/postline/commit/7dab39c)) _(by glennmichael123)_
- **composer**: align live preview panel and trim settings css ([028fcdc](https://github.com/stacksjs/postline/commit/028fcdc)) _(by glennmichael123)_
- **ui**: preserve contrast when hovering selected controls ([e26b174](https://github.com/stacksjs/postline/commit/e26b174)) _(by glennmichael123)_
- **ci**: wait for queue selection status hydration before clearing selection ([5817b88](https://github.com/stacksjs/postline/commit/5817b88)) _(by Chris)_
- **ci**: allow cold deferred Channels fragment load in sharded browser flows ([aae397b](https://github.com/stacksjs/postline/commit/aae397b)) _(by Chris)_
- **desktop**: ad-hoc sign temporary desktop-check copy for Developer ID builds ([9168074](https://github.com/stacksjs/postline/commit/9168074)) _(by Chris)_
- **desktop**: invoke buddy CLI via bun on Windows and allow Windows resume in release ([e3dc7df](https://github.com/stacksjs/postline/commit/e3dc7df)) _(by Chris)_

## ⚡ Performance Improvements

- **desktop**: update @stacksjs/ts-cache to 0.1.11 with externalized dependencies ([fc6690b](https://github.com/stacksjs/postline/commit/fc6690b)) _(by Chris)_
- **desktop**: enable Rust fat LTO, strip unwind tables, and disable UnRAR in macOS ClamAV scanner ([3aaa4fb](https://github.com/stacksjs/postline/commit/3aaa4fb)) _(by Chris)_
- **desktop**: update bun-query-builder to 0.6.9 and pin macOS 13.0 home-app v0.3.3 digest ([4a7a316](https://github.com/stacksjs/postline/commit/4a7a316)) _(by Chris)_
- **ci**: split browser flows shard, upgrade cache action to v6.1, and optimize release installs ([b395663](https://github.com/stacksjs/postline/commit/b395663)) _(by Chris)_
- **desktop**: upgrade to slim home-app v0.3.3 and prune unused desktop adapters ([001fb3e](https://github.com/stacksjs/postline/commit/001fb3e)) _(by Chris)_
- **ci**: shard browser checks into parallel views, flows, and README jobs ([5e03089](https://github.com/stacksjs/postline/commit/5e03089)) _(by Chris)_
- **desktop**: upgrade slim home-app runtime to v0.3.2 ([7040660](https://github.com/stacksjs/postline/commit/7040660)) _(by Chris)_
- **desktop**: adopt ts-images 0.2.39 codecs/resize subpaths and prune unused codecs ([31ea364](https://github.com/stacksjs/postline/commit/31ea364)) _(by Chris)_
- **desktop**: trim unused OpenSSL 3.6 algorithms and scale CI Cargo jobs ([dc08364](https://github.com/stacksjs/postline/commit/dc08364)) _(by Chris)_
- **ci**: parallelize Spanish browser checks, cache desktop runtimes, and clean up release workflow ([5c24310](https://github.com/stacksjs/postline/commit/5c24310)) _(by Chris)_
- **desktop**: share built views, cache Craft runtimes, and use 7-Zip on Windows ([0bc28ac](https://github.com/stacksjs/postline/commit/0bc28ac)) _(by Chris)_
- **desktop**: share OpenSSL libraries and strip Rust symbols in macOS ClamAV scanner ([dd40eb0](https://github.com/stacksjs/postline/commit/dd40eb0)) _(by Chris)_
- **desktop**: deduplicate nested packages and prune unused modules from desktop bundle ([d152e02](https://github.com/stacksjs/postline/commit/d152e02)) _(by Chris)_
- **stx**: adopt STX 0.2.1021 and enforce 60 KB runtime budget ([47acb8b](https://github.com/stacksjs/postline/commit/47acb8b)) _(by glennmichael123)_ ([#186](https://github.com/stacksjs/postline/issues/186), [#55](https://github.com/stacksjs/postline/issues/55), [#61](https://github.com/stacksjs/postline/issues/61))

## ♻️ Code Refactoring

- **desktop**: adopt home-app v0.3.4 and remove duplicated runtime shims ([15f4b87](https://github.com/stacksjs/postline/commit/15f4b87)) _(by Chris)_

## 📝 Documentation

- fix missing spaces around bold spans ([edb3270](https://github.com/stacksjs/postline/commit/edb3270)) _(by glennmichael123)_

## Contributors

- _Chris_
- _glennmichael123_

[Compare changes](https://github.com/stacksjs/postline/compare/v0.2.0...v0.3.0)

## ✨ Features

- **desktop**: pin home-app v0.3.1 with minor-GC and socket fixes ([a89e69c](https://github.com/stacksjs/postline/commit/a89e69c)) _(by Chris)_
- **desktop**: switch macOS DMG and add slim Windows and Linux home-app builders ([63976b4](https://github.com/stacksjs/postline/commit/63976b4)) _(by Chris)_
- **desktop**: add slim home-app bundler and web asset staging ([9b2c8ac](https://github.com/stacksjs/postline/commit/9b2c8ac)) _(by Chris)_
- **desktop**: add home-app keychain, workspace language, and scanner adapters ([bd9a168](https://github.com/stacksjs/postline/commit/bd9a168)) _(by Chris)_
- **release**: stage and retain notarized Mac artifacts before feed publication (#297) ([0922064](https://github.com/stacksjs/postline/commit/0922064)) _(by Chris)_ ([#297](https://github.com/stacksjs/postline/issues/297))
- **inbox**: import rendered X Chat threads from Mac browser session and verify independent Bluesky PDS link cards ([c37c62b](https://github.com/stacksjs/postline/commit/c37c62b)) _(by Chris)_ ([#121](https://github.com/stacksjs/postline/issues/121), [#132](https://github.com/stacksjs/postline/issues/132))

## 🐛 Bug Fixes

- **a11y**: restore keyboard focus directly to remove and attach buttons after removing composer images (#160) ([4ed3d73](https://github.com/stacksjs/postline/commit/4ed3d73)) _(by Chris)_ ([#160](https://github.com/stacksjs/postline/issues/160))
- **composer**: keep hidden class on blog title input so rich-text editor waits for single blog mode ([36ea4b5](https://github.com/stacksjs/postline/commit/36ea4b5)) _(by Chris)_
- **composer**: keep postRows independent of format toggle so x-for preserves textarea focus ([0a763b8](https://github.com/stacksjs/postline/commit/0a763b8)) _(by Chris)_
- **composer**: keep attachment warnings outside deferred rows and trim composer HTML (#187) ([5b54927](https://github.com/stacksjs/postline/commit/5b54927)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **a11y**: reposition focused tooltips on scroll and disable dev debugbar in browser checks (#160) ([f85015a](https://github.com/stacksjs/postline/commit/f85015a)) _(by Chris)_ ([#160](https://github.com/stacksjs/postline/issues/160))
- **a11y**: autofocus Close button in mobile More dialog header (#160) ([6752cd8](https://github.com/stacksjs/postline/commit/6752cd8)) _(by Chris)_ ([#160](https://github.com/stacksjs/postline/issues/160))
- **ci**: expect timeline-blogs-sidebar alongside timeline-posts in populated Timeline check ([b11cd78](https://github.com/stacksjs/postline/commit/b11cd78)) _(by Chris)_
- **a11y**: report aria-busy='false' on idle workspace action buttons (#160) ([5687634](https://github.com/stacksjs/postline/commit/5687634)) _(by Chris)_ ([#160](https://github.com/stacksjs/postline/issues/160))
- **workspace**: avoid auto-retrying failed deferred fragments on redundant active mutations ([e693ce2](https://github.com/stacksjs/postline/commit/e693ce2)) _(by Chris)_
- **a11y**: keep command palette header actions focusable while panel loads (#160) ([8d89c62](https://github.com/stacksjs/postline/commit/8d89c62)) _(by Chris)_ ([#160](https://github.com/stacksjs/postline/issues/160))
- **ci**: sync sidebar collapse on late Craft bridge ready and update Queue hydration check ([963ffba](https://github.com/stacksjs/postline/commit/963ffba)) _(by Chris)_
- **timeline**: harden feed/OPML parsing, localize FollowedBlog errors, and improve timeline a11y (#299, #160, #252) ([1188f92](https://github.com/stacksjs/postline/commit/1188f92)) _(by Chris)_ ([#299](https://github.com/stacksjs/postline/issues/299), [#160](https://github.com/stacksjs/postline/issues/160), [#252](https://github.com/stacksjs/postline/issues/252))
- **ci**: align production CSS groups, tooltip aria-describedby, Craft 0.0.585 same-origin smoke, and marketing CSS bundle ([0a4b236](https://github.com/stacksjs/postline/commit/0a4b236)) _(by Chris)_
- **desktop**: restore exact pinned OpenSSL 3.6.5 sha256 digest ([0cfafb2](https://github.com/stacksjs/postline/commit/0cfafb2)) _(by Chris)_
- **deploy**: derive SSH public key for Hetzner production deploy ([fbfb300](https://github.com/stacksjs/postline/commit/fbfb300)) _(by Chris)_

## ⚡ Performance Improvements

- **workspace**: keep every app page under 30 KB HTML and sync tooltip aria-label (#187) ([1782205](https://github.com/stacksjs/postline/commit/1782205)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **marketing**: reduce mobile homepage style/layout work and bundle marketing CSS ([478961d](https://github.com/stacksjs/postline/commit/478961d)) _(by Chris)_ ([#257](https://github.com/stacksjs/postline/issues/257), [#160](https://github.com/stacksjs/postline/issues/160))
- **desktop**: shrink Mac app & DMG by >120 MB and speed up startup ([0eb0fdb](https://github.com/stacksjs/postline/commit/0eb0fdb)) _(by Chris)_

## 📝 Documentation

- update Mac install guide for notarized v0.2.0, X Chat import, and staged release resume (#227, #228, #121, #297) ([da4b4dc](https://github.com/stacksjs/postline/commit/da4b4dc)) _(by Chris)_ ([#227](https://github.com/stacksjs/postline/issues/227), [#228](https://github.com/stacksjs/postline/issues/228), [#121](https://github.com/stacksjs/postline/issues/121), [#297](https://github.com/stacksjs/postline/issues/297))

## 💚 Continuous Integration

- **release**: build slim macOS, Windows, and Linux bundles and attach via Pantry ([fe515a2](https://github.com/stacksjs/postline/commit/fe515a2)) _(by Chris)_

## 🔧 Chores

- **desktop**: ignore desktop build outputs and register internal web root env ([259c5f8](https://github.com/stacksjs/postline/commit/259c5f8)) _(by Chris)_
- **deps**: adopt Stacks 0.75.800, STX 0.2.1020, Craft 0.0.585 and share workspace tooltip ([c23b753](https://github.com/stacksjs/postline/commit/c23b753)) _(by Chris)_ ([stacksjs/stacks#3537](https://github.com/stacksjs/stacks/issues/3537), [#135](https://github.com/stacksjs/postline/issues/135), [#187](https://github.com/stacksjs/postline/issues/187), [#160](https://github.com/stacksjs/postline/issues/160), [#61](https://github.com/stacksjs/postline/issues/61))

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/postline/compare/v0.1.2...v0.2.0)

## ✨ Features

- **timeline**: add personalized blog following, auto-discovery, and OPML ([cbf0eac](https://github.com/stacksjs/postline/commit/cbf0eac)) _(by Chris)_

## 🐛 Bug Fixes

- **release**: record the tag's commit in the Pantry receipt ([f0917d4](https://github.com/stacksjs/postline/commit/f0917d4)) _(by Chris)_
- **release**: publish a dispatched release, and resume from a built run ([216b82f](https://github.com/stacksjs/postline/commit/216b82f)) _(by Chris)_ ([#297](https://github.com/stacksjs/postline/issues/297))
- **release**: use the runner's git in the release jobs ([817ee1b](https://github.com/stacksjs/postline/commit/817ee1b)) _(by Chris)_

## Contributors

- _Chris_

[Compare changes](https://github.com/stacksjs/postline/compare/v0.1.1...v0.1.2)

## ✨ Features

- **threads**: ask for a reconnect at Cleanup preview ([b50bd48](https://github.com/stacksjs/postline/commit/b50bd48)) _(by Chris)_ ([#291](https://github.com/stacksjs/postline/issues/291))
- **threads**: request cleanup permission on opt-in ([3aec34e](https://github.com/stacksjs/postline/commit/3aec34e)) _(by Chris)_ ([#291](https://github.com/stacksjs/postline/issues/291))
- **social**: add multi-account X browser sessions, headless bulk purge, and UI polish ([cced4d4](https://github.com/stacksjs/postline/commit/cced4d4)) _(by Chris)_
- **desktop**: bundle and supervise the Mac upload scanner ([059f3b7](https://github.com/stacksjs/postline/commit/059f3b7)) _(by Chris)_ ([#47](https://github.com/stacksjs/postline/issues/47))
- **container**: scan media in Docker Compose installs ([563247a](https://github.com/stacksjs/postline/commit/563247a)) _(by Chris)_ ([#47](https://github.com/stacksjs/postline/issues/47))
- **composer**: malware scan post attachments ([714efa3](https://github.com/stacksjs/postline/commit/714efa3)) _(by Chris)_ ([#47](https://github.com/stacksjs/postline/issues/47))
- **analytics**: read selected X post engagement in the Mac browser ([45e24ce](https://github.com/stacksjs/postline/commit/45e24ce)) _(by Chris)_ ([#121](https://github.com/stacksjs/postline/issues/121), [#135](https://github.com/stacksjs/postline/issues/135))
- **release**: share desktop artifact preparation with replacement Macs ([19e3eaf](https://github.com/stacksjs/postline/commit/19e3eaf)) _(by Chris)_ ([#236](https://github.com/stacksjs/postline/issues/236))
- **settings**: unify Channels and Cleanup in Settings ([2438d19](https://github.com/stacksjs/postline/commit/2438d19)) _(by Chris)_ ([#170](https://github.com/stacksjs/postline/issues/170))
- **ui**: share the sidebar disclosure and defer Channels controls ([65be330](https://github.com/stacksjs/postline/commit/65be330)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144), [#187](https://github.com/stacksjs/postline/issues/187), [#192](https://github.com/stacksjs/postline/issues/192))
- **settings**: open Channels in the Settings window ([c77bcdc](https://github.com/stacksjs/postline/commit/c77bcdc)) _(by Chris)_ ([#170](https://github.com/stacksjs/postline/issues/170))
- **campaigns**: share dated calendar icon actions ([9fd201e](https://github.com/stacksjs/postline/commit/9fd201e)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144), [#160](https://github.com/stacksjs/postline/issues/160))
- **linkedin**: support native PKCE sign-in on Mac ([3ef5660](https://github.com/stacksjs/postline/commit/3ef5660)) _(by Chris)_ ([#171](https://github.com/stacksjs/postline/issues/171), [#192](https://github.com/stacksjs/postline/issues/192), [#228](https://github.com/stacksjs/postline/issues/228))
- **ios**: identify a server workspace before sign-in ([07c611b](https://github.com/stacksjs/postline/commit/07c611b)) _(by Chris)_ ([#282](https://github.com/stacksjs/postline/issues/282))
- **i18n**: translate all six network setup guides ([e99e85a](https://github.com/stacksjs/postline/commit/e99e85a)) _(by Chris)_ ([#252](https://github.com/stacksjs/postline/issues/252), [#228](https://github.com/stacksjs/postline/issues/228), [#171](https://github.com/stacksjs/postline/issues/171))
- **i18n**: translate Composer counts and queued edits ([031b252](https://github.com/stacksjs/postline/commit/031b252)) _(by Chris)_ ([#252](https://github.com/stacksjs/postline/issues/252))
- **i18n**: localize Composer attachment controls and warnings ([63835c7](https://github.com/stacksjs/postline/commit/63835c7)) _(by Chris)_ ([#252](https://github.com/stacksjs/postline/issues/252))
- **i18n**: translate the Composer saved text library ([9d58bd9](https://github.com/stacksjs/postline/commit/9d58bd9)) _(by Chris)_ ([#252](https://github.com/stacksjs/postline/issues/252))
- **x**: configure a public OAuth client in Channels ([5a97ee6](https://github.com/stacksjs/postline/commit/5a97ee6)) _(by Chris)_ ([#171](https://github.com/stacksjs/postline/issues/171), [#192](https://github.com/stacksjs/postline/issues/192))
- **i18n**: translate Composer variants and thread controls ([42ef519](https://github.com/stacksjs/postline/commit/42ef519)) _(by Chris)_ ([#252](https://github.com/stacksjs/postline/issues/252))
- **x**: delete published browser posts from Queue ([f10fb3b](https://github.com/stacksjs/postline/commit/f10fb3b)) _(by Chris)_ ([#120](https://github.com/stacksjs/postline/issues/120))
- **x**: publish threads through the browser composer ([7c77125](https://github.com/stacksjs/postline/commit/7c77125)) _(by Chris)_ ([#120](https://github.com/stacksjs/postline/issues/120))
- **x**: link verified browser posts from Queue ([d9e4f79](https://github.com/stacksjs/postline/commit/d9e4f79)) _(by Chris)_ ([#120](https://github.com/stacksjs/postline/issues/120))
- **x**: pace Mac browser listening checks ([2f4c1cd](https://github.com/stacksjs/postline/commit/2f4c1cd)) _(by Chris)_ ([#121](https://github.com/stacksjs/postline/issues/121), [#122](https://github.com/stacksjs/postline/issues/122))
- **x**: preserve image descriptions in browser posts ([8fb2cc3](https://github.com/stacksjs/postline/commit/8fb2cc3)) _(by Chris)_ ([#120](https://github.com/stacksjs/postline/issues/120))
- **x**: publish single posts through the signed-in browser ([67adf40](https://github.com/stacksjs/postline/commit/67adf40)) _(by Chris)_ ([#120](https://github.com/stacksjs/postline/issues/120), [#122](https://github.com/stacksjs/postline/issues/122))
- **x**: check browser composer health daily ([d01e242](https://github.com/stacksjs/postline/commit/d01e242)) _(by Chris)_ ([#122](https://github.com/stacksjs/postline/issues/122))
- bring the desktop workspace layout to Postline ([a692d52](https://github.com/stacksjs/postline/commit/a692d52)) _(by Chris)_
- **i18n**: translate Composer submission feedback ([61bf9aa](https://github.com/stacksjs/postline/commit/61bf9aa)) _(by Chris)_
- **i18n**: translate Composer controls and publishing actions ([b517c22](https://github.com/stacksjs/postline/commit/b517c22)) _(by Chris)_
- **i18n**: translate workspace data controls ([c60aa74](https://github.com/stacksjs/postline/commit/c60aa74)) _(by Chris)_
- **i18n**: translate sign-in and first-run setup ([2e2f865](https://github.com/stacksjs/postline/commit/2e2f865)) _(by Chris)_
- **i18n**: translate account security settings ([174e45f](https://github.com/stacksjs/postline/commit/174e45f)) _(by Chris)_
- **i18n**: translate publishing and update preferences ([2f7b8de](https://github.com/stacksjs/postline/commit/2f7b8de)) _(by Chris)_
- **i18n**: translate Settings navigation and common panes ([4c15699](https://github.com/stacksjs/postline/commit/4c15699)) _(by Chris)_
- **i18n**: translate campaign planning ([d7012b0](https://github.com/stacksjs/postline/commit/d7012b0)) _(by Chris)_
- **x**: open profile and mentions in the isolated session ([e198114](https://github.com/stacksjs/postline/commit/e198114)) _(by Chris)_
- **i18n**: translate channel management ([3f9d494](https://github.com/stacksjs/postline/commit/3f9d494)) _(by Chris)_
- **i18n**: translate Analytics and tracked links ([a8b0980](https://github.com/stacksjs/postline/commit/a8b0980)) _(by Chris)_
- **i18n**: translate Listening rules and mentions ([a28d831](https://github.com/stacksjs/postline/commit/a28d831)) _(by Chris)_
- **i18n**: translate Inbox conversations and mentions ([2ec912f](https://github.com/stacksjs/postline/commit/2ec912f)) _(by Chris)_
- **i18n**: translate Blog management into Spanish ([0753a52](https://github.com/stacksjs/postline/commit/0753a52)) _(by Chris)_
- **i18n**: translate the Bluesky Timeline into Spanish ([78fadf9](https://github.com/stacksjs/postline/commit/78fadf9)) _(by Chris)_
- **settings**: add Notifications and About panes ([04afe2f](https://github.com/stacksjs/postline/commit/04afe2f)) _(by Chris)_
- **i18n**: translate Activity and scheduler status into Spanish ([1bab81f](https://github.com/stacksjs/postline/commit/1bab81f)) _(by Chris)_
- **i18n**: translate Queue and scheduling controls into Spanish ([f3e4531](https://github.com/stacksjs/postline/commit/f3e4531)) _(by Chris)_ ([#252](https://github.com/stacksjs/postline/issues/252))
- **publishing**: attach and queue MP4 videos for Bluesky and Mastodon ([5942123](https://github.com/stacksjs/postline/commit/5942123)) _(by Chris)_ ([#241](https://github.com/stacksjs/postline/issues/241))
- **composer**: support native Bluesky and Mastodon post options ([d401518](https://github.com/stacksjs/postline/commit/d401518)) _(by Chris)_ ([#254](https://github.com/stacksjs/postline/issues/254))
- **publishing**: queue first comments for LinkedIn and Instagram ([be86765](https://github.com/stacksjs/postline/commit/be86765)) _(by Chris)_ ([#242](https://github.com/stacksjs/postline/issues/242))
- **inbox**: sync and reply to X direct messages with paid API controls ([a4d2e69](https://github.com/stacksjs/postline/commit/a4d2e69)) _(by Chris)_ ([#123](https://github.com/stacksjs/postline/issues/123), [stacksjs/stacks#3461](https://github.com/stacksjs/stacks/issues/3461))

## 🐛 Bug Fixes

- **i18n**: localize saved attachment errors ([c60463a](https://github.com/stacksjs/postline/commit/c60463a)) _(by Chris)_ ([#252](https://github.com/stacksjs/postline/issues/252))
- serialize Postline desktop releases across tags ([f31f98f](https://github.com/stacksjs/postline/commit/f31f98f)) _(by Chris)_ ([#193](https://github.com/stacksjs/postline/issues/193), [#297](https://github.com/stacksjs/postline/issues/297))
- show verified requirements for the Mac download ([25ecec8](https://github.com/stacksjs/postline/commit/25ecec8)) _(by Chris)_ ([#191](https://github.com/stacksjs/postline/issues/191), [#227](https://github.com/stacksjs/postline/issues/227), [#228](https://github.com/stacksjs/postline/issues/228), [#287](https://github.com/stacksjs/postline/issues/287))
- preserve current-page paths in marketing generation ([6ef9a09](https://github.com/stacksjs/postline/commit/6ef9a09)) _(by Chris)_ ([#58](https://github.com/stacksjs/postline/issues/58))
- check responsive image origins in production budgets ([984d3fe](https://github.com/stacksjs/postline/commit/984d3fe)) _(by Chris)_ ([#55](https://github.com/stacksjs/postline/issues/55), [#188](https://github.com/stacksjs/postline/issues/188))
- **mastodon**: keep account lists usable when an instance is missing ([9ebe1da](https://github.com/stacksjs/postline/commit/9ebe1da)) _(by Chris)_
- **test**: wait for the Spanish cleanup preview control ([55ffed7](https://github.com/stacksjs/postline/commit/55ffed7)) _(by Chris)_
- **test**: run Threads cleanup check before Spanish channels pane restoration ([66bdbfe](https://github.com/stacksjs/postline/commit/66bdbfe)) _(by Chris)_
- **test**: isolate browser fixtures from ambient workspace state ([2f6b25c](https://github.com/stacksjs/postline/commit/2f6b25c)) _(by Chris)_
- **ci**: run production browser checks with ClamAV ([a80641e](https://github.com/stacksjs/postline/commit/a80641e)) _(by Chris)_
- **ci**: run clamd during production browser upload checks ([5b3665a](https://github.com/stacksjs/postline/commit/5b3665a)) _(by Chris)_
- **ci**: exercise the share extension with sandboxing enabled ([a399ea9](https://github.com/stacksjs/postline/commit/a399ea9)) _(by Chris)_
- **release**: retry distribution with the verified desktop artifacts ([b65d0f1](https://github.com/stacksjs/postline/commit/b65d0f1)) _(by Chris)_
- **ci**: pass Linux sandbox flags to Chrome extension check and use node in CI summary ([beceb0d](https://github.com/stacksjs/postline/commit/beceb0d)) _(by Chris)_
- **ci**: start Chrome for Testing with its renderer sandbox ([c6c707b](https://github.com/stacksjs/postline/commit/c6c707b)) _(by Chris)_
- **release**: keep the artifact build on the triggering commit ([f711335](https://github.com/stacksjs/postline/commit/f711335)) _(by Chris)_
- **release**: use the exact GitHub Actions CI verdict ([e91e031](https://github.com/stacksjs/postline/commit/e91e031)) _(by Chris)_
- **setup**: keep Craft out of the portable bootstrap ([9cc92a2](https://github.com/stacksjs/postline/commit/9cc92a2)) _(by Chris)_
- **build**: verify scanner architecture with Xcode lipo ([0974609](https://github.com/stacksjs/postline/commit/0974609)) _(by Chris)_
- **ci**: scan attachments with the bundled Mac runtime ([a542e0d](https://github.com/stacksjs/postline/commit/a542e0d)) _(by Chris)_
- **ci**: run native browser assertions on macOS ([ba06769](https://github.com/stacksjs/postline/commit/ba06769)) _(by Chris)_
- **desktop**: package the Ventura-compatible Craft WebView ([13bb15c](https://github.com/stacksjs/postline/commit/13bb15c)) _(by Chris)_ ([#287](https://github.com/stacksjs/postline/issues/287), [#257](https://github.com/stacksjs/postline/issues/257))
- **analytics**: retain reported Mastodon quote counts ([6a41729](https://github.com/stacksjs/postline/commit/6a41729)) _(by Chris)_
- **campaigns**: focus the brief when it opens ([1fe728d](https://github.com/stacksjs/postline/commit/1fe728d)) _(by Chris)_
- **release**: require Pantry credentials and preserve fallback parity ([30c12ab](https://github.com/stacksjs/postline/commit/30c12ab)) _(by Chris)_
- **release**: identify the unsupported binary platform ([ec98b8d](https://github.com/stacksjs/postline/commit/ec98b8d)) _(by Chris)_ ([#287](https://github.com/stacksjs/postline/issues/287))
- **release**: require macOS arm64 deployment targets ([13d8cc1](https://github.com/stacksjs/postline/commit/13d8cc1)) _(by Chris)_ ([#287](https://github.com/stacksjs/postline/issues/287))
- **i18n**: localize Blog image and media errors ([c6bd83d](https://github.com/stacksjs/postline/commit/c6bd83d)) _(by Chris)_ ([#252](https://github.com/stacksjs/postline/issues/252))
- **threads**: bind cleanup consent to the authorized credential ([a0fcfa4](https://github.com/stacksjs/postline/commit/a0fcfa4)) _(by Chris)_ ([#291](https://github.com/stacksjs/postline/issues/291))
- **publish**: preserve receipts when relay shutdown fails ([ee94de6](https://github.com/stacksjs/postline/commit/ee94de6)) _(by Chris)_ ([#295](https://github.com/stacksjs/postline/issues/295))
- **cleanup**: hold the lease until active deletes settle ([d44c331](https://github.com/stacksjs/postline/commit/d44c331)) _(by Chris)_ ([#294](https://github.com/stacksjs/postline/issues/294))
- **publish**: clean up converted images on batch failure ([9376c09](https://github.com/stacksjs/postline/commit/9376c09)) _(by Chris)_ ([#293](https://github.com/stacksjs/postline/issues/293))
- **dev**: synchronize vendored Stacks defaults ([aa0bacf](https://github.com/stacksjs/postline/commit/aa0bacf)) _(by Chris)_ ([#292](https://github.com/stacksjs/postline/issues/292))
- **i18n**: translate account and cleanup guidance ([21a34e8](https://github.com/stacksjs/postline/commit/21a34e8)) _(by Chris)_
- **i18n**: localize Postline automation guidance ([dd191b3](https://github.com/stacksjs/postline/commit/dd191b3)) _(by Chris)_
- **analytics**: discard responses for changed deliveries ([2baf9cd](https://github.com/stacksjs/postline/commit/2baf9cd)) _(by Chris)_
- **analytics**: refresh each account’s latest deliveries ([cdd7dac](https://github.com/stacksjs/postline/commit/cdd7dac)) _(by Chris)_
- **analytics**: report destinations in their publication period ([a06841c](https://github.com/stacksjs/postline/commit/a06841c)) _(by Chris)_
- **marketing**: reserve space for the network marquee ([a5f5eaf](https://github.com/stacksjs/postline/commit/a5f5eaf)) _(by Chris)_
- **macos**: include deferred X cleanup in the compiled agent ([6407a43](https://github.com/stacksjs/postline/commit/6407a43)) _(by Chris)_ ([#120](https://github.com/stacksjs/postline/issues/120))
- **a11y**: name the cleanup account choices ([5ff2c10](https://github.com/stacksjs/postline/commit/5ff2c10)) _(by Chris)_ ([#160](https://github.com/stacksjs/postline/issues/160))
- **cleanup**: recover ongoing deletion after interruption ([5d637f1](https://github.com/stacksjs/postline/commit/5d637f1)) _(by Chris)_ ([#290](https://github.com/stacksjs/postline/issues/290))
- **x**: keep sign-in guidance on the affected browser profile ([f3f9781](https://github.com/stacksjs/postline/commit/f3f9781)) _(by Chris)_
- **x**: preserve browser cleanup work and partial listings ([cd69c24](https://github.com/stacksjs/postline/commit/cd69c24)) _(by Chris Breuer)_ ([#120](https://github.com/stacksjs/postline/issues/120))
- **ui**: match explicit Composer and Queue boolean states ([295a98c](https://github.com/stacksjs/postline/commit/295a98c)) _(by Chris Breuer)_ ([#61](https://github.com/stacksjs/postline/issues/61))
- **composer**: the Blog editor's Heading, Quote and list buttons work ([bc1d030](https://github.com/stacksjs/postline/commit/bc1d030)) _(by glennmichael123)_
- **i18n**: link to localized owner account recovery ([d83f36a](https://github.com/stacksjs/postline/commit/d83f36a)) _(by Chris)_ ([#227](https://github.com/stacksjs/postline/issues/227), [#252](https://github.com/stacksjs/postline/issues/252))
- **composer**: the long-form editor's toolbar is always on screen ([672e488](https://github.com/stacksjs/postline/commit/672e488)) _(by glennmichael123)_
- **composer**: the long-form editor draws its prompt and shares the post's styling ([53d1b73](https://github.com/stacksjs/postline/commit/53d1b73)) _(by glennmichael123)_
- **blog**: a published post's Markdown is styled, not flattened ([35e87ae](https://github.com/stacksjs/postline/commit/35e87ae)) _(by glennmichael123)_

## ⚡ Performance Improvements

- **composer**: defer queued post restoration ([2080ccf](https://github.com/stacksjs/postline/commit/2080ccf)) _(by Chris)_ ([#186](https://github.com/stacksjs/postline/issues/186))
- simplify decorative workspace loading placeholders ([91f00fe](https://github.com/stacksjs/postline/commit/91f00fe)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187), [#160](https://github.com/stacksjs/postline/issues/160))
- trim shared workspace navigation markup ([8cd943a](https://github.com/stacksjs/postline/commit/8cd943a)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187), [#160](https://github.com/stacksjs/postline/issues/160))
- **activity**: defer scheduler rows and send pagination ([e18e7ec](https://github.com/stacksjs/postline/commit/e18e7ec)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **marketing**: animate the network marquee only in view ([65d8a99](https://github.com/stacksjs/postline/commit/65d8a99)) _(by Chris)_
- **listening**: load inbox controls for saved watches ([9717942](https://github.com/stacksjs/postline/commit/9717942)) _(by Chris)_
- **marketing**: prioritize the hero screenshot on desktop ([00587c9](https://github.com/stacksjs/postline/commit/00587c9)) _(by Chris)_
- **queue**: read only the restored view on open ([a069202](https://github.com/stacksjs/postline/commit/a069202)) _(by Chris)_
- **analytics**: load tracked-link tools near the viewport ([ea63258](https://github.com/stacksjs/postline/commit/ea63258)) _(by Chris)_
- **campaigns**: defer controls and list states ([5e639c8](https://github.com/stacksjs/postline/commit/5e639c8)) _(by Chris)_
- **writing**: defer empty and recovery panels ([641505c](https://github.com/stacksjs/postline/commit/641505c)) _(by Chris)_
- **marketing**: render current-page links with the page ([be511c8](https://github.com/stacksjs/postline/commit/be511c8)) _(by Chris)_
- **inbox**: defer conversation list panels ([09a6c9e](https://github.com/stacksjs/postline/commit/09a6c9e)) _(by Chris)_
- **timeline**: defer feed and recovery panels ([906ce90](https://github.com/stacksjs/postline/commit/906ce90)) _(by Chris)_
- **activity**: defer alerts and send result panels ([ca7189e](https://github.com/stacksjs/postline/commit/ca7189e)) _(by Chris)_
- **settings**: read AI configuration on first visit to its pane ([2c61554](https://github.com/stacksjs/postline/commit/2c61554)) _(by Chris)_
- **queue**: defer empty and error panels ([4d1a616](https://github.com/stacksjs/postline/commit/4d1a616)) _(by Chris)_
- **listening**: defer optional watch and inbox controls ([7891c32](https://github.com/stacksjs/postline/commit/7891c32)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **marketing**: avoid a second font download on mobile ([7df3462](https://github.com/stacksjs/postline/commit/7df3462)) _(by Chris)_ ([#257](https://github.com/stacksjs/postline/issues/257))
- **workspace**: reuse sidebar labels and shortcuts ([1c3123b](https://github.com/stacksjs/postline/commit/1c3123b)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **app**: parallelize crossposting and purge, add hot indexes, batch bootstrap, and long-poll X browser workers ([5f00a00](https://github.com/stacksjs/postline/commit/5f00a00)) _(by Chris)_
- **marketing**: limit balanced headings to wider screens ([550e8d5](https://github.com/stacksjs/postline/commit/550e8d5)) _(by Chris)_
- **marketing**: render network animation copies on demand ([3ea03e8](https://github.com/stacksjs/postline/commit/3ea03e8)) _(by Chris)_
- **marketing**: simplify mobile homepage rendering ([b3211a4](https://github.com/stacksjs/postline/commit/b3211a4)) _(by Chris)_
- **workspace**: share sidebar styles across pages ([46030bf](https://github.com/stacksjs/postline/commit/46030bf)) _(by Chris)_
- **composer**: load Blog toolbar with the editor ([5d166e4](https://github.com/stacksjs/postline/commit/5d166e4)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **site**: render a static network list on phones ([c28adba](https://github.com/stacksjs/postline/commit/c28adba)) _(by Chris)_ ([#257](https://github.com/stacksjs/postline/issues/257))
- **site**: serve responsive screenshot variants ([452e1ff](https://github.com/stacksjs/postline/commit/452e1ff)) _(by Chris)_ ([#257](https://github.com/stacksjs/postline/issues/257))
- **auth**: skip the workspace router on standalone pages ([2521efd](https://github.com/stacksjs/postline/commit/2521efd)) _(by Chris)_ ([#186](https://github.com/stacksjs/postline/issues/186), [#227](https://github.com/stacksjs/postline/issues/227))
- **workspace**: shorten repeated control markup ([f08f48a](https://github.com/stacksjs/postline/commit/f08f48a)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **desktop**: cache verified unsigned Mac scanner binaries ([d876036](https://github.com/stacksjs/postline/commit/d876036)) _(by Chris)_ ([#288](https://github.com/stacksjs/postline/issues/288), [#236](https://github.com/stacksjs/postline/issues/236))
- **composer**: prepare request payloads on demand ([ec554b0](https://github.com/stacksjs/postline/commit/ec554b0)) _(by Chris)_ ([#186](https://github.com/stacksjs/postline/issues/186), [#187](https://github.com/stacksjs/postline/issues/187))
- **composer**: defer preview and queued edit code ([968ea17](https://github.com/stacksjs/postline/commit/968ea17)) _(by Chris)_ ([#186](https://github.com/stacksjs/postline/issues/186), [#187](https://github.com/stacksjs/postline/issues/187))
- **queue**: share Queue tab styles ([19e4557](https://github.com/stacksjs/postline/commit/19e4557)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **settings**: defer the General pane ([7ac609c](https://github.com/stacksjs/postline/commit/7ac609c)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187), [#252](https://github.com/stacksjs/postline/issues/252))
- **workspace**: flatten icon and retry button markup ([7aaa57e](https://github.com/stacksjs/postline/commit/7aaa57e)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **workspace**: render shared toolbar buttons directly ([2306d51](https://github.com/stacksjs/postline/commit/2306d51)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187), [#160](https://github.com/stacksjs/postline/issues/160))
- **listening**: defer Mac X options until selected ([2976210](https://github.com/stacksjs/postline/commit/2976210)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187), [#160](https://github.com/stacksjs/postline/issues/160))
- **inbox**: defer X account actions until needed ([4a291a7](https://github.com/stacksjs/postline/commit/4a291a7)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **workspace**: reuse the keyboard focus outline ([9d7217e](https://github.com/stacksjs/postline/commit/9d7217e)) _(by Chris)_ ([#160](https://github.com/stacksjs/postline/issues/160), [#187](https://github.com/stacksjs/postline/issues/187))
- **composer**: use smaller buttons for plain actions ([0e29334](https://github.com/stacksjs/postline/commit/0e29334)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **composer**: defer the live preview markup ([cd03499](https://github.com/stacksjs/postline/commit/cd03499)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **ui**: trim repeated toolbar classes from workspace HTML ([6a4cbe3](https://github.com/stacksjs/postline/commit/6a4cbe3)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **queue**: slim the initial action controls ([ae3e021](https://github.com/stacksjs/postline/commit/ae3e021)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187), [#160](https://github.com/stacksjs/postline/issues/160))
- **queue**: use native controls in loaded rows ([e86c185](https://github.com/stacksjs/postline/commit/e86c185)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187), [#160](https://github.com/stacksjs/postline/issues/160))
- **composer**: defer provider options and first comments ([fe2504c](https://github.com/stacksjs/postline/commit/fe2504c)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187), [#160](https://github.com/stacksjs/postline/issues/160))
- **queue**: load list rows only when needed ([22002c4](https://github.com/stacksjs/postline/commit/22002c4)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **ui**: shrink the shared workspace navigation ([a15b713](https://github.com/stacksjs/postline/commit/a15b713)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187), [#160](https://github.com/stacksjs/postline/issues/160))
- **listening**: defer saved watches and mentions until needed ([c329ee3](https://github.com/stacksjs/postline/commit/c329ee3)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **ui**: use the shared native button for icon actions ([f698dfa](https://github.com/stacksjs/postline/commit/f698dfa)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187), [#160](https://github.com/stacksjs/postline/issues/160))

## ♻️ Code Refactoring

- **composer**: use the Stacks Markdown parser ([f64ab3f](https://github.com/stacksjs/postline/commit/f64ab3f)) _(by Chris)_
- **feeds**: parse draft feeds with ts-xml ([b9f2f4c](https://github.com/stacksjs/postline/commit/b9f2f4c)) _(by Chris)_ ([#289](https://github.com/stacksjs/postline/issues/289))
- **channels**: render setup guides with native Markdown ([2428849](https://github.com/stacksjs/postline/commit/2428849)) _(by Chris)_ ([#228](https://github.com/stacksjs/postline/issues/228), [#289](https://github.com/stacksjs/postline/issues/289))
- **queue**: bind action visibility on the buttons ([a72e514](https://github.com/stacksjs/postline/commit/a72e514)) _(by Chris)_ ([#160](https://github.com/stacksjs/postline/issues/160), [#187](https://github.com/stacksjs/postline/issues/187), [stacksjs/stx#2281](https://github.com/stacksjs/stx/issues/2281))
- **ui**: adopt shared buttons across the workspace ([0f9387d](https://github.com/stacksjs/postline/commit/0f9387d)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144))
- **composer**: share Saved Text dialog actions ([14ebfc7](https://github.com/stacksjs/postline/commit/14ebfc7)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144))
- **ui**: share Inbox, Listening, and Campaign controls ([a2b34c7](https://github.com/stacksjs/postline/commit/a2b34c7)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144))
- **queue**: use shared tabs and action buttons ([53152ea](https://github.com/stacksjs/postline/commit/53152ea)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144))
- **composer**: use shared controls for attachment actions ([c4cd2c7](https://github.com/stacksjs/postline/commit/c4cd2c7)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144))
- **ui**: use shared buttons for Queue and passkey actions ([617bed1](https://github.com/stacksjs/postline/commit/617bed1)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144), [#160](https://github.com/stacksjs/postline/issues/160))
- **queue**: use shared buttons for search ([79224b7](https://github.com/stacksjs/postline/commit/79224b7)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144), [#160](https://github.com/stacksjs/postline/issues/160))
- **settings**: extract the shared Channels controls ([455dd2d](https://github.com/stacksjs/postline/commit/455dd2d)) _(by Chris)_ ([#170](https://github.com/stacksjs/postline/issues/170), [#171](https://github.com/stacksjs/postline/issues/171))
- **auth**: use shared sign-in and setup buttons ([2ac9db4](https://github.com/stacksjs/postline/commit/2ac9db4)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144), [#160](https://github.com/stacksjs/postline/issues/160), [#227](https://github.com/stacksjs/postline/issues/227))
- **ui**: share tracked link and public inbox buttons ([17e333d](https://github.com/stacksjs/postline/commit/17e333d)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144), [#160](https://github.com/stacksjs/postline/issues/160))
- **channels**: use shared developer app actions ([47d58ff](https://github.com/stacksjs/postline/commit/47d58ff)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144))
- **channels**: use shared account action buttons ([e339f98](https://github.com/stacksjs/postline/commit/e339f98)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144))
- **blog**: use shared management buttons ([03c8aac](https://github.com/stacksjs/postline/commit/03c8aac)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144), [#54](https://github.com/stacksjs/postline/issues/54))
- **inbox**: use shared buttons for message actions ([49e701a](https://github.com/stacksjs/postline/commit/49e701a)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144))
- **ui**: use shared workspace action buttons ([0fd7d0c](https://github.com/stacksjs/postline/commit/0fd7d0c)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144), [#160](https://github.com/stacksjs/postline/issues/160))
- **desktop**: use the Stacks webview build ([0b21756](https://github.com/stacksjs/postline/commit/0b21756)) _(by Chris)_
- **ui**: use shared status badges ([2a020e2](https://github.com/stacksjs/postline/commit/2a020e2)) _(by Chris)_ ([#146](https://github.com/stacksjs/postline/issues/146))
- **composer**: share save and publish payload construction ([1401a00](https://github.com/stacksjs/postline/commit/1401a00)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **campaigns**: use shared workspace controls and utility styles ([dabc679](https://github.com/stacksjs/postline/commit/dabc679)) _(by Chris)_ ([#153](https://github.com/stacksjs/postline/issues/153), [#144](https://github.com/stacksjs/postline/issues/144))
- **timeline**: use shared utility styles for the feed ([deac344](https://github.com/stacksjs/postline/commit/deac344)) _(by Chris)_ ([#153](https://github.com/stacksjs/postline/issues/153))
- **ui**: use STX segmented controls for workspace views ([ecaeea9](https://github.com/stacksjs/postline/commit/ecaeea9)) _(by Chris)_ ([#146](https://github.com/stacksjs/postline/issues/146))
- **ui**: share workspace page headers and cards ([b1d508d](https://github.com/stacksjs/postline/commit/b1d508d)) _(by Chris)_ ([#145](https://github.com/stacksjs/postline/issues/145))
- **ui**: use STX for workspace and campaign toasts ([098cbf0](https://github.com/stacksjs/postline/commit/098cbf0)) _(by Chris)_ ([#148](https://github.com/stacksjs/postline/issues/148))
- **composer**: drive post drafting and editing from signals ([ca62c96](https://github.com/stacksjs/postline/commit/ca62c96)) _(by Chris)_ ([#162](https://github.com/stacksjs/postline/issues/162))
- **composer**: render per-network copy from signals ([4977c1a](https://github.com/stacksjs/postline/commit/4977c1a)) _(by Chris)_ ([#162](https://github.com/stacksjs/postline/issues/162))
- **composer**: use signals for draft storage and metadata ([bb5c51c](https://github.com/stacksjs/postline/commit/bb5c51c)) _(by Chris)_ ([#162](https://github.com/stacksjs/postline/issues/162))
- **desktop**: bind alerts to the workspace lifecycle ([afcf0c6](https://github.com/stacksjs/postline/commit/afcf0c6)) _(by Chris)_ ([#155](https://github.com/stacksjs/postline/issues/155), [#200](https://github.com/stacksjs/postline/issues/200))
- **ui**: import workspace notifications directly ([b8719e0](https://github.com/stacksjs/postline/commit/b8719e0)) _(by Chris)_ ([#155](https://github.com/stacksjs/postline/issues/155), [#148](https://github.com/stacksjs/postline/issues/148))
- **ui**: import publishing and passkey clients where used ([7260f30](https://github.com/stacksjs/postline/commit/7260f30)) _(by Chris)_ ([#155](https://github.com/stacksjs/postline/issues/155))
- **ui**: drive workspace shell controls with STX state ([8cd8fb0](https://github.com/stacksjs/postline/commit/8cd8fb0)) _(by Chris)_ ([#155](https://github.com/stacksjs/postline/issues/155))
- **ui**: share network chips and avatars ([8713be6](https://github.com/stacksjs/postline/commit/8713be6)) _(by Chris)_ ([#150](https://github.com/stacksjs/postline/issues/150))
- **ui**: share Postline browser helpers ([1fde3a0](https://github.com/stacksjs/postline/commit/1fde3a0)) _(by Chris)_ ([#154](https://github.com/stacksjs/postline/issues/154))
- **networks**: use the framework's drivers instead of Postline's subclasses ([1235b03](https://github.com/stacksjs/postline/commit/1235b03)) _(by Chris)_
- **ui**: colours by role, with a light and a dark value each ([1498199](https://github.com/stacksjs/postline/commit/1498199)) _(by Chris)_ ([#141](https://github.com/stacksjs/postline/issues/141))
- **ui**: one type scale and three weights in the app ([2187478](https://github.com/stacksjs/postline/commit/2187478)) _(by Chris)_ ([#140](https://github.com/stacksjs/postline/issues/140))

## 📝 Documentation

- **site**: explain both X connection options ([6b359c7](https://github.com/stacksjs/postline/commit/6b359c7)) _(by Chris)_
- **ci**: explain the hosted marketing checks ([75af1f5](https://github.com/stacksjs/postline/commit/75af1f5)) _(by Chris)_
- explain connecting multiple X browser accounts ([a746092](https://github.com/stacksjs/postline/commit/a746092)) _(by Chris)_
- **css**: drop two config notes that no longer hold ([d8be9c7](https://github.com/stacksjs/postline/commit/d8be9c7)) _(by glennmichael123)_ ([stacksjs/ts-css#50](https://github.com/stacksjs/ts-css/issues/50), [stacksjs/ts-css#51](https://github.com/stacksjs/ts-css/issues/51), [stacksjs/stx#1867](https://github.com/stacksjs/stx/issues/1867))
- pin the replacement Mac release toolchain ([53944ef](https://github.com/stacksjs/postline/commit/53944ef)) _(by Chris)_ ([#236](https://github.com/stacksjs/postline/issues/236))
- document ClamAV limits for Postline uploads ([b4692c8](https://github.com/stacksjs/postline/commit/b4692c8)) _(by Chris)_ ([#47](https://github.com/stacksjs/postline/issues/47))
- **setup**: clarify the first-run channel handoff ([9e589e6](https://github.com/stacksjs/postline/commit/9e589e6)) _(by Chris)_ ([#227](https://github.com/stacksjs/postline/issues/227))
- **ci**: the release token is limited to Postline ([b555600](https://github.com/stacksjs/postline/commit/b555600)) _(by Chris)_ ([#235](https://github.com/stacksjs/postline/issues/235))
- describe the self-hosted stylesheet setting ([244b837](https://github.com/stacksjs/postline/commit/244b837)) _(by Chris)_ ([#185](https://github.com/stacksjs/postline/issues/185))
- **ci**: explain runner capacity holds ([ba6c426](https://github.com/stacksjs/postline/commit/ba6c426)) _(by Chris)_ ([#236](https://github.com/stacksjs/postline/issues/236))
- record the Mac update and notarization checks ([9ad3ad3](https://github.com/stacksjs/postline/commit/9ad3ad3)) _(by Chris)_ ([#191](https://github.com/stacksjs/postline/issues/191), [#193](https://github.com/stacksjs/postline/issues/193), [#227](https://github.com/stacksjs/postline/issues/227))
- verify owner account recovery in Docker ([dc59097](https://github.com/stacksjs/postline/commit/dc59097)) _(by Chris)_ ([#227](https://github.com/stacksjs/postline/issues/227))
- **networks**: align engagement and inbox coverage ([a998884](https://github.com/stacksjs/postline/commit/a998884)) _(by Chris)_
- **ci**: describe updating the Postline runner ([3b3ba8c](https://github.com/stacksjs/postline/commit/3b3ba8c)) _(by Chris)_
- **inbox**: clarify where X direct messages are supported ([3e8d24f](https://github.com/stacksjs/postline/commit/3e8d24f)) _(by Chris)_
- **x**: explain API and browser-session reads ([bbe29a3](https://github.com/stacksjs/postline/commit/bbe29a3)) _(by Chris)_
- **channels**: share the network setup guides with Settings ([27f4033](https://github.com/stacksjs/postline/commit/27f4033)) _(by Chris)_ ([#171](https://github.com/stacksjs/postline/issues/171), [#228](https://github.com/stacksjs/postline/issues/228))
- describe the X API changes on upgrade ([1b06c11](https://github.com/stacksjs/postline/commit/1b06c11)) _(by Chris)_ ([#123](https://github.com/stacksjs/postline/issues/123))
- finish the Postline terminology pass ([e0b4439](https://github.com/stacksjs/postline/commit/e0b4439)) _(by Chris)_ ([#231](https://github.com/stacksjs/postline/issues/231))
- verify the three source hosting services ([147f0b2](https://github.com/stacksjs/postline/commit/147f0b2)) _(by Chris)_ ([#227](https://github.com/stacksjs/postline/issues/227), [#230](https://github.com/stacksjs/postline/issues/230))
- align product terminology across the site and app ([3fb14b7](https://github.com/stacksjs/postline/commit/3fb14b7)) _(by Chris)_ ([#231](https://github.com/stacksjs/postline/issues/231))
- **ci**: document bringing up a replacement Mac runner ([2778821](https://github.com/stacksjs/postline/commit/2778821)) _(by Chris)_ ([#236](https://github.com/stacksjs/postline/issues/236))
- publish Postline guides on the production site ([9dba781](https://github.com/stacksjs/postline/commit/9dba781)) _(by Chris)_ ([#229](https://github.com/stacksjs/postline/issues/229))
- upgrade notes and a release checklist, with a tested v0.1.1 upgrade ([b1f2400](https://github.com/stacksjs/postline/commit/b1f2400)) _(by Chris)_ ([#238](https://github.com/stacksjs/postline/issues/238))
- install, first run, and a page for every network ([ab8d02d](https://github.com/stacksjs/postline/commit/ab8d02d)) _(by Chris)_ ([#227](https://github.com/stacksjs/postline/issues/227), [#228](https://github.com/stacksjs/postline/issues/228))
- README and runbooks match the repo ([e464977](https://github.com/stacksjs/postline/commit/e464977)) _(by Chris)_ ([#230](https://github.com/stacksjs/postline/issues/230))
- running Postline on a server, including over a local network ([a32ce5f](https://github.com/stacksjs/postline/commit/a32ce5f)) _(by Chris)_ ([#218](https://github.com/stacksjs/postline/issues/218))
- **env**: .env.example documents every key the app reads, and only those ([f539a57](https://github.com/stacksjs/postline/commit/f539a57)) _(by Chris)_ ([#212](https://github.com/stacksjs/postline/issues/212), [#206](https://github.com/stacksjs/postline/issues/206))
- buddy dev runs the scheduler; schedule:run on a server ([650bc12](https://github.com/stacksjs/postline/commit/650bc12)) _(by Chris)_ ([#214](https://github.com/stacksjs/postline/issues/214))
- remove the inherited framework manual and trim the changelog ([45a9d2b](https://github.com/stacksjs/postline/commit/45a9d2b)) _(by Chris)_ ([#69](https://github.com/stacksjs/postline/issues/69))
- add the production plan ([c6a6942](https://github.com/stacksjs/postline/commit/c6a6942)) _(by Chris)_

## 💄 Styles

- **site**: sort the new marketing classes ([c685920](https://github.com/stacksjs/postline/commit/c685920)) _(by Chris)_
- sort utility classes after the colour token rename ([132e248](https://github.com/stacksjs/postline/commit/132e248)) _(by Chris)_

## ✅ Tests

- **analytics**: stub the guarded Mastodon transport ([1676734](https://github.com/stacksjs/postline/commit/1676734)) _(by Chris)_ ([#135](https://github.com/stacksjs/postline/issues/135))
- **desktop**: verify the bundled macOS minimum end to end ([2463606](https://github.com/stacksjs/postline/commit/2463606)) _(by Chris)_ ([#287](https://github.com/stacksjs/postline/issues/287))
- **browser**: track bootstrap requests across route changes ([cb03d29](https://github.com/stacksjs/postline/commit/cb03d29)) _(by Chris)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **build**: enforce deferred STX assets in production ([a9f8de2](https://github.com/stacksjs/postline/commit/a9f8de2)) _(by Chris)_ ([#186](https://github.com/stacksjs/postline/issues/186))
- **cleanup**: verify provider overlap in both workspace locales ([5a4379e](https://github.com/stacksjs/postline/commit/5a4379e)) _(by Chris)_ ([#252](https://github.com/stacksjs/postline/issues/252), [#291](https://github.com/stacksjs/postline/issues/291))
- **desktop**: verify idle cleanup recovery lookup ([f1108d6](https://github.com/stacksjs/postline/commit/f1108d6)) _(by Chris)_ ([#296](https://github.com/stacksjs/postline/issues/296))
- **analytics**: verify X metrics route to the selected profile ([5b13374](https://github.com/stacksjs/postline/commit/5b13374)) _(by Chris)_
- **browser**: measure layout shifts after response release ([3a60613](https://github.com/stacksjs/postline/commit/3a60613)) _(by Chris Breuer)_ ([#187](https://github.com/stacksjs/postline/issues/187))
- **browser**: stretch browser check waits when the machine is busy ([5c94089](https://github.com/stacksjs/postline/commit/5c94089)) _(by Chris)_
- **auth**: verify the localized owner recovery links ([fe35494](https://github.com/stacksjs/postline/commit/fe35494)) _(by Chris)_ ([#227](https://github.com/stacksjs/postline/issues/227))
- **settings**: open General before checking workspace errors ([3961058](https://github.com/stacksjs/postline/commit/3961058)) _(by Chris)_ ([#227](https://github.com/stacksjs/postline/issues/227))
- run the first-owner race in the isolated suite ([6e2e2e3](https://github.com/stacksjs/postline/commit/6e2e2e3)) _(by Chris)_ ([#227](https://github.com/stacksjs/postline/issues/227), [#236](https://github.com/stacksjs/postline/issues/236))
- **release**: isolate artifact gate scenarios ([f63c406](https://github.com/stacksjs/postline/commit/f63c406)) _(by Chris)_ ([#59](https://github.com/stacksjs/postline/issues/59), [#234](https://github.com/stacksjs/postline/issues/234))
- **desktop**: verify the scanner archive deployment targets ([a1bf86e](https://github.com/stacksjs/postline/commit/a1bf86e)) _(by Chris)_ ([#47](https://github.com/stacksjs/postline/issues/47))
- **desktop**: enforce the macOS deployment floor for scanner binaries ([8a4f5e9](https://github.com/stacksjs/postline/commit/8a4f5e9)) _(by Chris)_ ([#47](https://github.com/stacksjs/postline/issues/47))
- **settings**: report passkey retry state on browser timeouts ([a74d7ea](https://github.com/stacksjs/postline/commit/a74d7ea)) _(by Chris)_ ([#160](https://github.com/stacksjs/postline/issues/160))
- **container**: exercise the changelog in marketing mode ([3fff71b](https://github.com/stacksjs/postline/commit/3fff71b)) _(by Chris)_ ([#58](https://github.com/stacksjs/postline/issues/58))
- **security**: cover retired job routes and missing consent flows ([7ff9af5](https://github.com/stacksjs/postline/commit/7ff9af5)) _(by Chris)_ ([#237](https://github.com/stacksjs/postline/issues/237))
- **browser**: verify Instagram Page selection through reload ([28fcff0](https://github.com/stacksjs/postline/commit/28fcff0)) _(by Chris)_ ([#128](https://github.com/stacksjs/postline/issues/128), [#160](https://github.com/stacksjs/postline/issues/160))
- **settings**: exercise the remembered Cleanup pane in Spanish ([5862b6b](https://github.com/stacksjs/postline/commit/5862b6b)) _(by Chris)_
- **channels**: check the visible Spanish consent status ([02f86b9](https://github.com/stacksjs/postline/commit/02f86b9)) _(by Chris)_
- **container**: validate externalized network guides ([46cc86c](https://github.com/stacksjs/postline/commit/46cc86c)) _(by Chris)_ ([#185](https://github.com/stacksjs/postline/issues/185), [#228](https://github.com/stacksjs/postline/issues/228))
- **queue**: wait for the deferred rescheduling control ([5faa8c2](https://github.com/stacksjs/postline/commit/5faa8c2)) _(by Chris)_
- **site**: cover document navigation menu cleanup ([1c5e9b0](https://github.com/stacksjs/postline/commit/1c5e9b0)) _(by Chris)_
- **desktop**: wait for deferred workspace controls to hydrate ([feeee18](https://github.com/stacksjs/postline/commit/feeee18)) _(by Chris)_
- **desktop**: verify Inbox errors in both locales ([3ffa779](https://github.com/stacksjs/postline/commit/3ffa779)) _(by Chris)_ ([#252](https://github.com/stacksjs/postline/issues/252))
- **browser**: wait for Channels when consent returns ([bd18e94](https://github.com/stacksjs/postline/commit/bd18e94)) _(by Chris)_
- **campaigns**: query the focusable calendar control ([d36b0f2](https://github.com/stacksjs/postline/commit/d36b0f2)) _(by Chris)_ ([#144](https://github.com/stacksjs/postline/issues/144), [#160](https://github.com/stacksjs/postline/issues/160))
- **upgrade**: verify publishing state migrates from v0.1.1 ([3dcf7d0](https://github.com/stacksjs/postline/commit/3dcf7d0)) _(by Chris)_
- **archive**: verify disposable media storage on ReviewOS ([4578bf5](https://github.com/stacksjs/postline/commit/4578bf5)) _(by Chris)_
- **composer**: verify persisted network options through Queue ([cb7b861](https://github.com/stacksjs/postline/commit/cb7b861)) _(by Chris)_
- **commands**: wait for the keyboard search field to be ready ([6ea6ecf](https://github.com/stacksjs/postline/commit/6ea6ecf)) _(by Chris)_
- **setup**: verify keyboard navigation to Queue ([64f7863](https://github.com/stacksjs/postline/commit/64f7863)) _(by Chris)_
- **docs**: verify fresh bootstrap and source hosting ([a69546f](https://github.com/stacksjs/postline/commit/a69546f)) _(by Chris)_ ([#230](https://github.com/stacksjs/postline/issues/230))
- **docs**: verify clean setup and seeded sign-in ([564bdbf](https://github.com/stacksjs/postline/commit/564bdbf)) _(by Chris)_ ([#230](https://github.com/stacksjs/postline/issues/230))
- **docs**: verify README setup on a clean checkout ([62860f6](https://github.com/stacksjs/postline/commit/62860f6)) _(by Chris)_ ([#230](https://github.com/stacksjs/postline/issues/230))
- **engine**: the scheduled jobs and accounts across networks ([9d5fbb7](https://github.com/stacksjs/postline/commit/9d5fbb7)) _(by Chris)_ ([#113](https://github.com/stacksjs/postline/issues/113))
- Threads is a default retention network now that it can delete ([69d2f87](https://github.com/stacksjs/postline/commit/69d2f87)) _(by Chris)_
- the waitlist's confirm link is a public route on purpose ([63fdfcd](https://github.com/stacksjs/postline/commit/63fdfcd)) _(by Chris)_
- tell marketing pages from app views by their layout, not their file name ([1cbd2e1](https://github.com/stacksjs/postline/commit/1cbd2e1)) _(by Chris)_
- give the suite a database of its own ([bd6a4b3](https://github.com/stacksjs/postline/commit/bd6a4b3)) _(by Chris)_ ([#62](https://github.com/stacksjs/postline/issues/62))

## 👷 Build System

- **desktop**: compile the scanner for the supported macOS target ([7f138ff](https://github.com/stacksjs/postline/commit/7f138ff)) _(by Chris)_ ([#47](https://github.com/stacksjs/postline/issues/47))
- a release refuses a commit CI has not passed ([cdab5fe](https://github.com/stacksjs/postline/commit/cdab5fe)) _(by Chris)_ ([#234](https://github.com/stacksjs/postline/issues/234))
- bundle the client scripts so a built site runs on a static host ([c5033c3](https://github.com/stacksjs/postline/commit/c5033c3)) _(by Chris)_ ([#179](https://github.com/stacksjs/postline/issues/179))

## 💚 Continuous Integration

- run one automatic marketing Lighthouse audit ([c05666f](https://github.com/stacksjs/postline/commit/c05666f)) _(by Chris)_ ([#257](https://github.com/stacksjs/postline/issues/257))
- migrate CI, desktop release, and deploy from ReviewOS to GitHub Actions ([4e01558](https://github.com/stacksjs/postline/commit/4e01558)) _(by Chris)_
- **release**: publish notarized DMG to Pantry registry via Pantry action ([1fd494e](https://github.com/stacksjs/postline/commit/1fd494e)) _(by Chris)_
- **marketing**: run Lighthouse on GitHub hosted runners ([cda57f8](https://github.com/stacksjs/postline/commit/cda57f8)) _(by Chris)_
- reuse system Git for Postline tests ([4cb4fe8](https://github.com/stacksjs/postline/commit/4cb4fe8)) _(by Chris Breuer)_ ([#236](https://github.com/stacksjs/postline/issues/236))
- use the Mac runner’s Git for lint ([e2a33d5](https://github.com/stacksjs/postline/commit/e2a33d5)) _(by Chris Breuer)_ ([#236](https://github.com/stacksjs/postline/issues/236))
- install only Bun for Postline type checking ([579e6d5](https://github.com/stacksjs/postline/commit/579e6d5)) _(by Chris)_ ([#236](https://github.com/stacksjs/postline/issues/236))
- keep release tag verification in its own queue ([19a7520](https://github.com/stacksjs/postline/commit/19a7520)) _(by Chris)_ ([#59](https://github.com/stacksjs/postline/issues/59), [#236](https://github.com/stacksjs/postline/issues/236))
- **desktop**: allow time for cold native scanner builds ([1987dcb](https://github.com/stacksjs/postline/commit/1987dcb)) _(by Chris)_ ([#47](https://github.com/stacksjs/postline/issues/47))
- verify both workspace languages in production ([eee2564](https://github.com/stacksjs/postline/commit/eee2564)) _(by Chris)_ ([#55](https://github.com/stacksjs/postline/issues/55), [#160](https://github.com/stacksjs/postline/issues/160), [#252](https://github.com/stacksjs/postline/issues/252))
- open every view in a real browser, and fix what it found on Timeline ([a2cf0ae](https://github.com/stacksjs/postline/commit/a2cf0ae)) _(by Chris)_ ([#80](https://github.com/stacksjs/postline/issues/80))
- build the site and fail on TypeScript left in dist ([9813d78](https://github.com/stacksjs/postline/commit/9813d78)) _(by Chris)_ ([#179](https://github.com/stacksjs/postline/issues/179))
- type check everything that ships, with one script ([fe00d59](https://github.com/stacksjs/postline/commit/fe00d59)) _(by Chris)_ ([#76](https://github.com/stacksjs/postline/issues/76))
- lint stx templates against baselines ([9851874](https://github.com/stacksjs/postline/commit/9851874)) _(by Chris)_ ([#77](https://github.com/stacksjs/postline/issues/77))
- run the compiled desktop check on every commit ([d992875](https://github.com/stacksjs/postline/commit/d992875)) _(by Chris)_ ([#77](https://github.com/stacksjs/postline/issues/77))

## 🔧 Chores

- **deps**: adopt Stacks 0.75.764 ([7ad175b](https://github.com/stacksjs/postline/commit/7ad175b)) _(by Chris)_
- **deps**: adopt Stacks 0.75.762 ([6b5f27b](https://github.com/stacksjs/postline/commit/6b5f27b)) _(by Chris)_ ([stacksjs/stacks#3537](https://github.com/stacksjs/stacks/issues/3537), [#135](https://github.com/stacksjs/postline/issues/135))
- adopt the published STX 0.2.988 packages ([d35280e](https://github.com/stacksjs/postline/commit/d35280e)) _(by Chris)_ ([#61](https://github.com/stacksjs/postline/issues/61), [#186](https://github.com/stacksjs/postline/issues/186), [#187](https://github.com/stacksjs/postline/issues/187))
- regenerate the workspace auto-import registry ([6e7d980](https://github.com/stacksjs/postline/commit/6e7d980)) _(by Chris)_ ([#49](https://github.com/stacksjs/postline/issues/49))
- adopt the published STX 0.2.980 packages ([ea0fccb](https://github.com/stacksjs/postline/commit/ea0fccb)) _(by Chris)_
- update deps ([0c3d6d2](https://github.com/stacksjs/postline/commit/0c3d6d2)) _(by Chris)_
- **gitignore**: keep .env backups untracked ([c56111c](https://github.com/stacksjs/postline/commit/c56111c)) _(by glennmichael123)_
- **deps**: adopt Stacks 0.75.730 ([adf1718](https://github.com/stacksjs/postline/commit/adf1718)) _(by Chris)_
- **deps**: update STX to 0.2.963 ([4120df4](https://github.com/stacksjs/postline/commit/4120df4)) _(by Chris)_ ([#61](https://github.com/stacksjs/postline/issues/61), [#252](https://github.com/stacksjs/postline/issues/252))
- **deps**: adopt Stacks 0.75.719 and STX 0.2.962 ([bfd81cd](https://github.com/stacksjs/postline/commit/bfd81cd)) _(by Chris)_
- **deps**: adopt Stacks 0.75.716 ([f8c6eb0](https://github.com/stacksjs/postline/commit/f8c6eb0)) _(by Chris)_ ([#138](https://github.com/stacksjs/postline/issues/138), [#192](https://github.com/stacksjs/postline/issues/192))
- **types**: register the workspace connection action ([285a000](https://github.com/stacksjs/postline/commit/285a000)) _(by Chris)_ ([#282](https://github.com/stacksjs/postline/issues/282))
- **models**: regenerate thread claim auto-imports ([cfa80ec](https://github.com/stacksjs/postline/commit/cfa80ec)) _(by Chris)_
- **deps**: upgrade Postline to Stacks 0.75.710 ([f41b719](https://github.com/stacksjs/postline/commit/f41b719)) _(by Chris)_ ([#112](https://github.com/stacksjs/postline/issues/112), [#200](https://github.com/stacksjs/postline/issues/200))
- **deps**: use Craft 0.0.548 in the Mac app ([b5bf93f](https://github.com/stacksjs/postline/commit/b5bf93f)) _(by Chris)_ ([#264](https://github.com/stacksjs/postline/issues/264))
- **deps**: adopt STX 0.2.960 ([86fdc3a](https://github.com/stacksjs/postline/commit/86fdc3a)) _(by Chris)_
- **deps**: adopt STX 0.2.959 for production CSS ([015fb5d](https://github.com/stacksjs/postline/commit/015fb5d)) _(by Chris)_
- **deps**: upgrade Postline to Stacks 0.75.708 ([e8bf435](https://github.com/stacksjs/postline/commit/e8bf435)) _(by Chris)_
- **deps**: upgrade Postline to Stacks 0.75.705 ([00812d0](https://github.com/stacksjs/postline/commit/00812d0)) _(by Chris)_ ([#72](https://github.com/stacksjs/postline/issues/72), [#128](https://github.com/stacksjs/postline/issues/128), [#135](https://github.com/stacksjs/postline/issues/135), [#193](https://github.com/stacksjs/postline/issues/193), [#204](https://github.com/stacksjs/postline/issues/204), [#230](https://github.com/stacksjs/postline/issues/230))
- **deps**: adopt published STX 0.2.955 ([54cae80](https://github.com/stacksjs/postline/commit/54cae80)) _(by Chris)_
- **site**: refresh workspace screenshots for shared headers ([ca23dc2](https://github.com/stacksjs/postline/commit/ca23dc2)) _(by Chris)_
- **deps**: align STX runtime, compiler, and components ([b576249](https://github.com/stacksjs/postline/commit/b576249)) _(by Chris)_
- **deploy**: add Postline’s encrypted production environment ([c84d707](https://github.com/stacksjs/postline/commit/c84d707)) _(by Chris)_ ([#206](https://github.com/stacksjs/postline/issues/206))
- **deps**: update stx to 0.2.953 and Pickier to 0.1.95 ([11769cf](https://github.com/stacksjs/postline/commit/11769cf)) _(by Chris)_
- upgrade stx to 0.2.949 ([4d52d80](https://github.com/stacksjs/postline/commit/4d52d80)) _(by Chris)_ ([#180](https://github.com/stacksjs/postline/issues/180))
- upgrade Stacks to 0.75.695 ([a9c3cb9](https://github.com/stacksjs/postline/commit/a9c3cb9)) _(by Chris)_
- upgrade Stacks to 0.75.694; number each Mac build ([b20f6d4](https://github.com/stacksjs/postline/commit/b20f6d4)) _(by Chris)_ ([#203](https://github.com/stacksjs/postline/issues/203))
- **deps**: stx 0.2.947, so an inlined script file can no longer take over the page's scope ([d18d5bc](https://github.com/stacksjs/postline/commit/d18d5bc)) _(by Chris)_
- upgrade Stacks to 0.75.693 ([2ee0da3](https://github.com/stacksjs/postline/commit/2ee0da3)) _(by Chris)_
- **deps**: stx 0.2.946, so built pages no longer carry the build machine's path ([4f4687f](https://github.com/stacksjs/postline/commit/4f4687f)) _(by Chris)_
- **deps**: pin the Craft runtime the Mac app is built with ([a3a3a67](https://github.com/stacksjs/postline/commit/a3a3a67)) _(by Chris)_ ([#68](https://github.com/stacksjs/postline/issues/68))
- **config**: keep only the config Postline reads ([78cd3b4](https://github.com/stacksjs/postline/commit/78cd3b4)) _(by Chris)_ ([#68](https://github.com/stacksjs/postline/issues/68))
- upgrade Stacks to 0.75.692; no newsletter signup outside the marketing site ([ae54368](https://github.com/stacksjs/postline/commit/ae54368)) _(by Chris)_
- **deps**: drop the unused payments package and state one Bun version ([0b464e0](https://github.com/stacksjs/postline/commit/0b464e0)) _(by Chris)_ ([#73](https://github.com/stacksjs/postline/issues/73))
- repository metadata that agrees with itself ([f445e5a](https://github.com/stacksjs/postline/commit/f445e5a)) _(by Chris)_ ([#81](https://github.com/stacksjs/postline/issues/81))
- drop workarounds and comments for upstream bugs long fixed ([d6870de](https://github.com/stacksjs/postline/commit/d6870de)) _(by Chris)_ ([#75](https://github.com/stacksjs/postline/issues/75), [#155](https://github.com/stacksjs/postline/issues/155), [#162](https://github.com/stacksjs/postline/issues/162), [#172](https://github.com/stacksjs/postline/issues/172))
- **database**: one name, database/postline.sqlite ([0f0fd0b](https://github.com/stacksjs/postline/commit/0f0fd0b)) _(by Chris)_ ([#71](https://github.com/stacksjs/postline/issues/71))
- upgrade Stacks to 0.75.690, so the waitlist's unsubscribe link works ([3b2b12f](https://github.com/stacksjs/postline/commit/3b2b12f)) _(by Chris)_
- drop a temporary local server entry from launch.json ([28e2e02](https://github.com/stacksjs/postline/commit/28e2e02)) _(by Chris)_
- upgrade Stacks to 0.75.687, so the waitlist's confirm link has a route ([7b2baa4](https://github.com/stacksjs/postline/commit/7b2baa4)) _(by Chris)_
- upgrade Stacks to 0.75.685, waitlist double opt-in, report-only CSP ([f6b0174](https://github.com/stacksjs/postline/commit/f6b0174)) _(by Chris)_ ([#90](https://github.com/stacksjs/postline/issues/90))
- **deps**: upgrade Stacks to 0.75.674 ([2a5a434](https://github.com/stacksjs/postline/commit/2a5a434)) _(by Chris)_ ([#73](https://github.com/stacksjs/postline/issues/73))
- **deps**: upgrade Stacks to 0.75.659 ([78819cb](https://github.com/stacksjs/postline/commit/78819cb)) _(by Chris)_ ([#73](https://github.com/stacksjs/postline/issues/73))
- regenerate the auto-import registry for the keepalive job ([8dfe212](https://github.com/stacksjs/postline/commit/8dfe212)) _(by Chris)_
- rename config/crosswind.ts to config/css.ts ([dfd05fa](https://github.com/stacksjs/postline/commit/dfd05fa)) _(by Chris)_ ([#74](https://github.com/stacksjs/postline/issues/74))
- remove the unused realtime service ([475bb0c](https://github.com/stacksjs/postline/commit/475bb0c)) _(by Chris)_ ([#67](https://github.com/stacksjs/postline/issues/67))
- **deps**: stacks 0.75.653, stx 0.2.927, ts-medium-editor 0.2.0, and drop the pins ([4aa9918](https://github.com/stacksjs/postline/commit/4aa9918)) _(by Chris)_ ([#73](https://github.com/stacksjs/postline/issues/73))
- replace the inherited .github files with Postline's own ([c824cd0](https://github.com/stacksjs/postline/commit/c824cd0)) _(by Chris)_ ([#70](https://github.com/stacksjs/postline/issues/70))
- remove the starter backend ([ac00ab4](https://github.com/stacksjs/postline/commit/ac00ab4)) _(by Chris)_ ([#66](https://github.com/stacksjs/postline/issues/66), [#44](https://github.com/stacksjs/postline/issues/44))
- remove the starter frontend and assets Postline does not use ([752a50b](https://github.com/stacksjs/postline/commit/752a50b)) _(by Chris)_ ([#64](https://github.com/stacksjs/postline/issues/64), [#65](https://github.com/stacksjs/postline/issues/65))

## 🎉 Miscellaneous

- Merge remote-tracking branch 'origin/main' ([58f6891](https://github.com/stacksjs/postline/commit/58f6891)) _(by Chris)_

## Contributors

- _Chris_
- _Chris Breuer_
- _glennmichael123_

## v0.1.1

[Compare changes](https://github.com/stacksjs/postline/compare/v0.1.0...v0.1.1)

## 🐛 Bug Fixes

- **ci**: build the release without a signing identity when none is set ([a398d76](https://github.com/stacksjs/postline/commit/a398d76)) _(by Chris)_
- **ci**: name the fetched Craft runtime in the release build ([3dad6f1](https://github.com/stacksjs/postline/commit/3dad6f1)) _(by Chris)_

## 🔧 Chores

- upgrade to Stacks 0.75.606 and drop the Craft runtime workaround ([e294175](https://github.com/stacksjs/postline/commit/e294175)) _(by Chris)_

## Contributors

- _Chris_

## v0.1.0

## 💥 Breaking Changes

- feat!: remove the publication product ([04cd09d](https://github.com/stacksjs/postline/commit/04cd09d)) _(by Chris)_

## ✨ Features

- **desktop**: self-contained Mac app with a native Settings window ([f7cb53b](https://github.com/stacksjs/postline/commit/f7cb53b)) _(by Chris)_
- **desktop**: bundle the app's routes and actions for a self-contained app ([950f086](https://github.com/stacksjs/postline/commit/950f086)) _(by Chris)_
- **release**: publish the desktop release through Pantry, and write the README ([67c8f86](https://github.com/stacksjs/postline/commit/67c8f86)) _(by Chris)_
- **site**: a modern identity and a new marketing site for Postline ([6dc7f1c](https://github.com/stacksjs/postline/commit/6dc7f1c)) _(by Chris)_
- **seeders**: add an application seeder structure, starting with a usable workspace ([9984171](https://github.com/stacksjs/postline/commit/9984171)) _(by glennmichael123)_ ([stacksjs/postline#42](https://github.com/stacksjs/postline/issues/42))
- **accounts**: connect several accounts per network, and cross-post to any of them ([d07b505](https://github.com/stacksjs/postline/commit/d07b505)) _(by Chris)_
- **settings**: delete posts automatically once they are N days old ([896ca21](https://github.com/stacksjs/postline/commit/896ca21)) _(by Chris)_
- **desktop**: ship a usable macOS app, with a DMG on every release ([f56d0d2](https://github.com/stacksjs/postline/commit/f56d0d2)) _(by Chris)_
- **cloud**: declare mail DNS so deploys reconcile it ([d38ec96](https://github.com/stacksjs/postline/commit/d38ec96)) _(by Chris Breuer)_
- **realtime**: make broadcasting actually reach readers ([6013721](https://github.com/stacksjs/postline/commit/6013721)) _(by Chris Breuer)_
- **composer**: rich text for long-form, on ts-medium-editor ([a45eb64](https://github.com/stacksjs/postline/commit/a45eb64)) _(by Chris Breuer)_
- **purge**: let the purge tool clear your own Discover feed ([2b33aa5](https://github.com/stacksjs/postline/commit/2b33aa5)) _(by Chris Breuer)_
- **read**: add the public reading surface ([822c46a](https://github.com/stacksjs/postline/commit/822c46a)) _(by Chris Breuer)_
- **publication**: add the management surface ([592c7a5](https://github.com/stacksjs/postline/commit/592c7a5)) _(by Chris Breuer)_
- **import**: bring a publication over from elsewhere ([f364a33](https://github.com/stacksjs/postline/commit/f364a33)) _(by Chris Breuer)_
- **comments**: keep the conversation with the post ([3be0dde](https://github.com/stacksjs/postline/commit/3be0dde)) _(by Chris Breuer)_
- **newsletter**: send every post to its readers ([595b707](https://github.com/stacksjs/postline/commit/595b707)) _(by Chris Breuer)_
- **billing**: add paid subscriptions ([50f2bbb](https://github.com/stacksjs/postline/commit/50f2bbb)) _(by Chris Breuer)_
- **discover**: build the Discover network ([51b90d7](https://github.com/stacksjs/postline/commit/51b90d7)) _(by Chris Breuer)_
- **marketing**: reframe the site around publishing ([32dc3dd](https://github.com/stacksjs/postline/commit/32dc3dd)) _(by Chris Breuer)_
- **inbox**: add Instagram DM support ([21ab44d](https://github.com/stacksjs/postline/commit/21ab44d)) _(by Chris Breuer)_
- **inbox**: read and reply to DMs across networks ([e1c496b](https://github.com/stacksjs/postline/commit/e1c496b)) _(by Chris Breuer)_
- **campaigns**: add Stacks launch playbook ([86a7b92](https://github.com/stacksjs/postline/commit/86a7b92)) _(by Chris Breuer)_
- **campaigns**: add AI builder assistant UI ([0fc6e7c](https://github.com/stacksjs/postline/commit/0fc6e7c)) _(by Chris)_
- **ai**: add campaign assistant service ([981a119](https://github.com/stacksjs/postline/commit/981a119)) _(by Chris)_
- **listening**: add keyword mention monitoring ([c7570c3](https://github.com/stacksjs/postline/commit/c7570c3)) _(by Chris)_
- **blog**: add long-form publishing workspace ([e5ba0af](https://github.com/stacksjs/postline/commit/e5ba0af)) _(by Chris)_
- **dev**: open Postline in a native window ([dcfbfee](https://github.com/stacksjs/postline/commit/dcfbfee)) _(by Chris)_
- **marketing**: lead with open source, add email capture, fix brand icons ([52eba42](https://github.com/stacksjs/postline/commit/52eba42)) _(by Chris)_
- **marketing**: feature and use-case pages behind a mega menu ([1a4239a](https://github.com/stacksjs/postline/commit/1a4239a)) _(by Chris)_
- **cloud**: deploy Postline as a tenant on the shared stacks box ([02b8ba9](https://github.com/stacksjs/postline/commit/02b8ba9)) _(by Chris)_
- **marketing**: componentize the landing page and fix its social metadata ([c6ec72a](https://github.com/stacksjs/postline/commit/c6ec72a)) _(by Chris)_
- **social**: add LinkedIn to bulk post deletion ([e925476](https://github.com/stacksjs/postline/commit/e925476)) _(by Chris)_
- **ui**: add danger zone bulk post deletion to accounts ([32667b9](https://github.com/stacksjs/postline/commit/32667b9)) _(by Chris)_
- **api**: expose purge preview and run endpoints ([1bec439](https://github.com/stacksjs/postline/commit/1bec439)) _(by Chris)_
- **social**: add PurgeService for bulk post deletion ([6941b8f](https://github.com/stacksjs/postline/commit/6941b8f)) _(by Chris)_
- **social**: add purge_runs audit table ([a94b3b4](https://github.com/stacksjs/postline/commit/a94b3b4)) _(by Chris)_
- **social**: add remote delete and own-post enumeration to drivers ([812becf](https://github.com/stacksjs/postline/commit/812becf)) _(by Chris)_
- per-network content variants for crossposting ([544c453](https://github.com/stacksjs/postline/commit/544c453)) _(by glennmichael123)_
- landing page sections 2–6 + scroll motion (Phases 2–7) ([081f52e](https://github.com/stacksjs/postline/commit/081f52e)) _(by glennmichael123)_
- add X/Twitter crossposting (OAuth2 PKCE, tweets, media, threads) ([5b1fab3](https://github.com/stacksjs/postline/commit/5b1fab3)) _(by glennmichael123)_
- serve post images publicly so Instagram/Threads can fetch uploaded files ([a273749](https://github.com/stacksjs/postline/commit/a273749)) _(by glennmichael123)_ ([#18](https://github.com/stacksjs/postline/issues/18))
- proactively refresh expiring OAuth tokens for Threads, LinkedIn, Instagram ([4916d28](https://github.com/stacksjs/postline/commit/4916d28)) _(by glennmichael123)_ ([#19](https://github.com/stacksjs/postline/issues/19), [#18](https://github.com/stacksjs/postline/issues/18))
- add LinkedIn image upload to the crosspost driver ([575d09e](https://github.com/stacksjs/postline/commit/575d09e)) _(by glennmichael123)_ ([#18](https://github.com/stacksjs/postline/issues/18))
- dark mode ([ea6ecf1](https://github.com/stacksjs/postline/commit/ea6ecf1)) _(by glennmichael123)_
- Mastodon crosspost driver ([030169d](https://github.com/stacksjs/postline/commit/030169d)) _(by glennmichael123)_
- actionable Bluesky publish errors + refresh-failure handling (#17) ([e771e1b](https://github.com/stacksjs/postline/commit/e771e1b)) _(by glennmichael123)_ ([#17](https://github.com/stacksjs/postline/issues/17))
- calendar view for the queue (#20) ([36baa1b](https://github.com/stacksjs/postline/commit/36baa1b)) _(by glennmichael123)_ ([#20](https://github.com/stacksjs/postline/issues/20))
- edit queued and scheduled posts (#21) ([3b4e3f8](https://github.com/stacksjs/postline/commit/3b4e3f8)) _(by glennmichael123)_ ([#21](https://github.com/stacksjs/postline/issues/21))
- queued posts carry title, link card, and image to publish ([aaace84](https://github.com/stacksjs/postline/commit/aaace84)) _(by glennmichael123)_

## 🐛 Bug Fixes

- **ci**: pin the Pantry action to its commit, not its tag object ([cd76f89](https://github.com/stacksjs/postline/commit/cd76f89)) _(by Chris)_
- **ci**: test against the database the app runs on ([7d96aae](https://github.com/stacksjs/postline/commit/7d96aae)) _(by Chris)_
- **ui**: show which chips and toggles are selected ([59307e1](https://github.com/stacksjs/postline/commit/59307e1)) _(by Chris)_
- **test**: boot auto-imports in tests ([cbcc3a0](https://github.com/stacksjs/postline/commit/cbcc3a0)) _(by Chris)_
- **settings**: the channels card covers every channel, not just Bluesky ([5cf962e](https://github.com/stacksjs/postline/commit/5cf962e)) _(by glennmichael123)_
- **seeder**: a seeded social identity is not connected ([39f21bb](https://github.com/stacksjs/postline/commit/39f21bb)) _(by glennmichael123)_
- **desktop,composer**: let Craft draw the window controls, and stop narrating ([d06bcfe](https://github.com/stacksjs/postline/commit/d06bcfe)) _(by glennmichael123)_
- **desktop**: open the workspace, and stop calling the app craft-runtime ([8e9e5af](https://github.com/stacksjs/postline/commit/8e9e5af)) _(by glennmichael123)_
- **auth**: honour the session cookie, so a browser can sign in ([b98b84f](https://github.com/stacksjs/postline/commit/b98b84f)) _(by glennmichael123)_ ([#45](https://github.com/stacksjs/postline/issues/45))
- **analytics**: guard an incomplete payload, and add the feature suite ([4abfe34](https://github.com/stacksjs/postline/commit/4abfe34)) _(by glennmichael123)_ ([stacksjs/stx#1933](https://github.com/stacksjs/stx/issues/1933))
- **accounts,env**: restore the Mastodon scope fix and the Twitter redirect host ([8bee97a](https://github.com/stacksjs/postline/commit/8bee97a)) _(by glennmichael123)_
- **newsletter**: a suppressed recipient is skipped, not failed ([a17d9a2](https://github.com/stacksjs/postline/commit/a17d9a2)) _(by glennmichael123)_
- **env**: empty mail credentials, not the string "null" ([3a599c5](https://github.com/stacksjs/postline/commit/3a599c5)) _(by glennmichael123)_
- **newsletter**: a failed send is no longer recorded as delivered ([5200710](https://github.com/stacksjs/postline/commit/5200710)) _(by glennmichael123)_
- **marketing**: give the layout the <main> the router swaps into ([b07d865](https://github.com/stacksjs/postline/commit/b07d865)) _(by glennmichael123)_ ([stacksjs/stx#1853](https://github.com/stacksjs/stx/issues/1853))
- **deploy**: pass 0.75's API-reachability check, and let any AI key pick the provider ([3030436](https://github.com/stacksjs/postline/commit/3030436)) _(by Chris)_
- **release**: stop release:patch building library packages this app doesn't ship ([9376fb6](https://github.com/stacksjs/postline/commit/9376fb6)) _(by Chris)_
- **campaigns**: let the planner use the feed and the blog ([7f7d88f](https://github.com/stacksjs/postline/commit/7f7d88f)) _(by Chris)_
- **settings**: quieter scheduled deletion, and a dark-mode consent box ([2f4c18f](https://github.com/stacksjs/postline/commit/2f4c18f)) _(by Chris)_
- **campaigns**: schedule in the campaign's time zone, and let AI plans use any key ([2a9f742](https://github.com/stacksjs/postline/commit/2a9f742)) _(by Chris)_
- **database**: snapshot the models this app actually has ([caef991](https://github.com/stacksjs/postline/commit/caef991)) _(by Chris Breuer)_
- **deploy**: drop the one-shot --force, and size the limits to the release ([73d00db](https://github.com/stacksjs/postline/commit/73d00db)) _(by Chris Breuer)_
- **deploy**: force the pending migration through, once ([0032ea9](https://github.com/stacksjs/postline/commit/0032ea9)) _(by Chris Breuer)_
- **deploy**: stop shipping the encrypted env to a box that cannot read it ([5636384](https://github.com/stacksjs/postline/commit/5636384)) _(by Chris Breuer)_
- **ci**: move off the Bun that segfaults on our preload ([67d3dad](https://github.com/stacksjs/postline/commit/67d3dad)) _(by Chris Breuer)_
- **ci**: type-check without a Bun runtime at all ([fd1e026](https://github.com/stacksjs/postline/commit/fd1e026)) _(by Chris Breuer)_
- **ci**: run tsc's native binary instead of crashing Bun on it ([2d49467](https://github.com/stacksjs/postline/commit/2d49467)) _(by Chris Breuer)_
- **typecheck**: cover config/ and routes/, and fix what that surfaced ([6f9c40a](https://github.com/stacksjs/postline/commit/6f9c40a)) _(by Chris Breuer)_
- **email**: declare DMARC where the deploy actually reads it ([a45e633](https://github.com/stacksjs/postline/commit/a45e633)) _(by Chris Breuer)_
- **email**: send from a zone we actually administer ([a9f0e19](https://github.com/stacksjs/postline/commit/a9f0e19)) _(by Chris Breuer)_
- **domains**: 301 the legacy postline host instead of serving it ([45b0c7a](https://github.com/stacksjs/postline/commit/45b0c7a)) _(by Chris Breuer)_
- **brand**: square the corners and fix the sign-in copy ([35e2fd9](https://github.com/stacksjs/postline/commit/35e2fd9)) _(by Chris Breuer)_
- **deps**: declare the packages we import directly ([978339a](https://github.com/stacksjs/postline/commit/978339a)) _(by Chris Breuer)_
- **subscribers**: actually send the confirmation email ([3162a8b](https://github.com/stacksjs/postline/commit/3162a8b)) _(by Chris Breuer)_
- **billing**: make Stripe actually work ([89f9bc0](https://github.com/stacksjs/postline/commit/89f9bc0)) _(by Chris Breuer)_
- **deploy**: skip production model generation ([ffdcc03](https://github.com/stacksjs/postline/commit/ffdcc03)) _(by Chris Breuer)_
- **deploy**: skip production database seeding ([11447d5](https://github.com/stacksjs/postline/commit/11447d5)) _(by Chris Breuer)_
- **buddy**: release inherited deploy lock ([5a45244](https://github.com/stacksjs/postline/commit/5a45244)) _(by Chris Breuer)_
- **deploy**: pass AI config to production API ([9159659](https://github.com/stacksjs/postline/commit/9159659)) _(by Chris Breuer)_
- **api**: expose production health status ([035759f](https://github.com/stacksjs/postline/commit/035759f)) _(by Chris Breuer)_
- **buddy**: close completed watchdog pipes ([006f6ab](https://github.com/stacksjs/postline/commit/006f6ab)) _(by Chris Breuer)_
- **ci**: use authorized deployment key ([8b59e0c](https://github.com/stacksjs/postline/commit/8b59e0c)) _(by Chris Breuer)_
- **ci**: provision deployment SSH key ([fedbc68](https://github.com/stacksjs/postline/commit/fedbc68)) _(by Chris Breuer)_
- **shell**: keep sidebar fixed and simplify navigation ([7687c4c](https://github.com/stacksjs/postline/commit/7687c4c)) _(by Chris)_
- **navigation**: make app tabs actionable and idempotent ([7de5d6f](https://github.com/stacksjs/postline/commit/7de5d6f)) _(by Chris)_
- **auth**: bypass login for local native app ([e8e3f72](https://github.com/stacksjs/postline/commit/e8e3f72)) _(by Chris)_
- **cloud**: stop shipping the local database to the server ([73b6838](https://github.com/stacksjs/postline/commit/73b6838)) _(by Chris)_
- **database**: keep the database out of the release tree ([a731ed2](https://github.com/stacksjs/postline/commit/a731ed2)) _(by Chris)_
- **cloud**: run Postline's own API process ([c12cd88](https://github.com/stacksjs/postline/commit/c12cd88)) _(by Chris)_
- **marketing**: prune generated pages whose slug is gone ([545a823](https://github.com/stacksjs/postline/commit/545a823)) _(by Chris)_

## ⚡ Performance Improvements

- **ci**: skip redundant deploy bootstrap ([451ae44](https://github.com/stacksjs/postline/commit/451ae44)) _(by Chris Breuer)_
- **router**: skip the action prefetch for safe-method routes ([99c9da0](https://github.com/stacksjs/postline/commit/99c9da0)) _(by Chris)_
- **logging**: cheap-exit log.debug when the configured level suppresses it ([63e7029](https://github.com/stacksjs/postline/commit/63e7029)) _(by Chris)_
- **router**: clear the per-middleware timeout timer after the race settles ([12fd2eb](https://github.com/stacksjs/postline/commit/12fd2eb)) _(by Chris)_
- **storage**: lazy-load the S3 client to keep ts-cloud off the import path ([74966ef](https://github.com/stacksjs/postline/commit/74966ef)) _(by Chris)_
- **orm**: lazy-load Babel in model AST helpers to speed dev boot ([c1aac9d](https://github.com/stacksjs/postline/commit/c1aac9d)) _(by Chris)_
- **dev**: keep Docs default-on but off the readiness gate ([4b464ed](https://github.com/stacksjs/postline/commit/4b464ed)) _(by Chris)_
- **dev**: parallelize primitive auto-imports and tighten the readiness poll ([173b032](https://github.com/stacksjs/postline/commit/173b032)) _(by Chris)_
- **dev**: skip the redundant preloader auto-import pass for dev servers ([d05523b](https://github.com/stacksjs/postline/commit/d05523b)) _(by Chris)_

## ♻️ Code Refactoring

- rename the app back to Postline ([d4cd91e](https://github.com/stacksjs/postline/commit/d4cd91e)) _(by Chris)_
- **newsletter**: use mail.sendOrFail rather than inspecting the result ([d64d5ee](https://github.com/stacksjs/postline/commit/d64d5ee)) _(by glennmichael123)_ ([stacksjs/stacks#2930](https://github.com/stacksjs/stacks/issues/2930), [#2930](https://github.com/stacksjs/postline/issues/2930))
- **theme**: own the pre-paint stamp in config, not in four places ([1a900e7](https://github.com/stacksjs/postline/commit/1a900e7)) _(by glennmichael123)_ ([stacksjs/stx#1788](https://github.com/stacksjs/stx/issues/1788), [stacksjs/stx#1794](https://github.com/stacksjs/stx/issues/1794))
- rename Postline to The Open Times ([c044c63](https://github.com/stacksjs/postline/commit/c044c63)) _(by Chris Breuer)_
- **accounts**: render the purge results declaratively ([8c0491f](https://github.com/stacksjs/postline/commit/8c0491f)) _(by glennmichael123)_
- **accounts**: replace the prohibited DOM patterns with composables ([159c73c](https://github.com/stacksjs/postline/commit/159c73c)) _(by glennmichael123)_
- **database**: regenerate schema from app models ([8af35f1](https://github.com/stacksjs/postline/commit/8af35f1)) _(by Chris)_
- **stx**: let stx own the document shell for the marketing layout ([f4aac40](https://github.com/stacksjs/postline/commit/f4aac40)) _(by glennmichael123)_ ([stacksjs/stx#1798](https://github.com/stacksjs/stx/issues/1798))
- **social**: re-export the shared types instead of copying them ([cc7947f](https://github.com/stacksjs/postline/commit/cc7947f)) _(by glennmichael123)_ ([stacksjs/stacks#2207](https://github.com/stacksjs/stacks/issues/2207))
- **types**: drop the ambient .d.ts for script-block locals ([2c9a850](https://github.com/stacksjs/postline/commit/2c9a850)) _(by glennmichael123)_
- **composer**: render the provider chips declaratively ([ba1961b](https://github.com/stacksjs/postline/commit/ba1961b)) _(by glennmichael123)_
- **composer**: replace the prohibited DOM patterns with composables ([32b77a2](https://github.com/stacksjs/postline/commit/32b77a2)) _(by glennmichael123)_
- **stx**: let stx own the document shell for the app layout ([267d47f](https://github.com/stacksjs/postline/commit/267d47f)) _(by glennmichael123)_ ([stacksjs/stx#1798](https://github.com/stacksjs/stx/issues/1798))
- **css**: move the mega-menu CSS into preflights ([3c15ee3](https://github.com/stacksjs/postline/commit/3c15ee3)) _(by glennmichael123)_
- **types**: annotate every parameter and return in the converted views ([a3e3f87](https://github.com/stacksjs/postline/commit/a3e3f87)) _(by glennmichael123)_
- **css**: move all CSS into config/crosswind.ts preflights ([2d10694](https://github.com/stacksjs/postline/commit/2d10694)) _(by glennmichael123)_
- **social**: use the upstream socials drivers ([0b0d93f](https://github.com/stacksjs/postline/commit/0b0d93f)) _(by Chris)_
- **stx**: bind layout keyboard shortcuts with useEventListener ([d7515ad](https://github.com/stacksjs/postline/commit/d7515ad)) _(by glennmichael123)_ ([stacksjs/stx#1794](https://github.com/stacksjs/stx/issues/1794))
- **stx**: drive login and settings with directives ([1ae1c81](https://github.com/stacksjs/postline/commit/1ae1c81)) _(by glennmichael123)_ ([stacksjs/stx#1794](https://github.com/stacksjs/stx/issues/1794), [#1788](https://github.com/stacksjs/postline/issues/1788))
- **stx**: drive timeline and queue with directives ([6edee2d](https://github.com/stacksjs/postline/commit/6edee2d)) _(by glennmichael123)_ ([stacksjs/stx#1793](https://github.com/stacksjs/stx/issues/1793))
- convert app views to semantic Crosswind tokens ([963ab74](https://github.com/stacksjs/postline/commit/963ab74)) _(by glennmichael123)_

## 📝 Documentation

- **ci**: record why the Mac runner's load limit is 6 per CPU ([ef16adb](https://github.com/stacksjs/postline/commit/ef16adb)) _(by Chris)_
- **ui**: the dark tokens key off the class, not the attribute ([10fac33](https://github.com/stacksjs/postline/commit/10fac33)) _(by glennmichael123)_
- **env,accounts**: X is pay-per-use now, and links cost more ([7039493](https://github.com/stacksjs/postline/commit/7039493)) _(by glennmichael123)_
- desktop build, release and App Store runbook ([6c80f3e](https://github.com/stacksjs/postline/commit/6c80f3e)) _(by Chris)_
- **stx**: normalize audit code spans ([46238a8](https://github.com/stacksjs/postline/commit/46238a8)) _(by Chris)_
- **social**: correct the PublishPostInput note ([096dbea](https://github.com/stacksjs/postline/commit/096dbea)) _(by glennmichael123)_
- **gate**: record that the stx gate is now upstream ([e1711a2](https://github.com/stacksjs/postline/commit/e1711a2)) _(by glennmichael123)_ ([stacksjs/stacks#2206](https://github.com/stacksjs/stacks/issues/2206))
- record why the last two stx conversions are blocked ([d80759d](https://github.com/stacksjs/postline/commit/d80759d)) _(by glennmichael123)_ ([stacksjs/stx#1798](https://github.com/stacksjs/stx/issues/1798), [stacksjs/stx#1799](https://github.com/stacksjs/stx/issues/1799))
- **env**: document the desktop build keys ([715ffc2](https://github.com/stacksjs/postline/commit/715ffc2)) _(by Chris)_
- **deps**: correct why bunfig is pinned ([db0a90c](https://github.com/stacksjs/postline/commit/db0a90c)) _(by Chris)_
- record the stx-native migration standard and runtime findings ([f8abaae](https://github.com/stacksjs/postline/commit/f8abaae)) _(by glennmichael123)_
- record the stx standards audit ([8d6a5d9](https://github.com/stacksjs/postline/commit/8d6a5d9)) _(by glennmichael123)_
- design and plan for media upload and per-network variants ([595ed0d](https://github.com/stacksjs/postline/commit/595ed0d)) _(by glennmichael123)_ ([#18](https://github.com/stacksjs/postline/issues/18))
- forbid AI attribution in commit messages and PRs ([1fa8661](https://github.com/stacksjs/postline/commit/1fa8661)) _(by glennmichael123)_
- link the community as stacksjs.com/discord ([d82c4f7](https://github.com/stacksjs/postline/commit/d82c4f7)) _(by Chris)_

## 💄 Styles

- **app**: refine product UI system ([c32cff1](https://github.com/stacksjs/postline/commit/c32cff1)) _(by Chris Breuer)_
- **accounts**: normalize channel settings ([e0a929d](https://github.com/stacksjs/postline/commit/e0a929d)) _(by Chris)_
- normalize analytics comment indentation ([ddaec62](https://github.com/stacksjs/postline/commit/ddaec62)) _(by Chris)_
- pickier --fix class-order and formatting cleanups ([52c26cf](https://github.com/stacksjs/postline/commit/52c26cf)) _(by glennmichael123)_

## ✅ Tests

- **crosspost**: pin thread chaining, and lift its rules out of the DB write ([a5debcc](https://github.com/stacksjs/postline/commit/a5debcc)) _(by glennmichael123)_ ([#40](https://github.com/stacksjs/postline/issues/40))
- **purge**: pin postline as purgeable ([0ae8db7](https://github.com/stacksjs/postline/commit/0ae8db7)) _(by Chris Breuer)_
- **social**: cover driver deletes and purge safeguards ([d980f18](https://github.com/stacksjs/postline/commit/d980f18)) _(by Chris)_
- cover the Bluesky publish path at the driver level ([30f199a](https://github.com/stacksjs/postline/commit/30f199a)) _(by glennmichael123)_

## 💚 Continuous Integration

- retire the GitHub Actions CI and release workflows ([f789d8a](https://github.com/stacksjs/postline/commit/f789d8a)) _(by Chris)_ ([#2](https://github.com/stacksjs/postline/issues/2))
- run every job on Postline's own Mac runner ([082a363](https://github.com/stacksjs/postline/commit/082a363)) _(by Chris)_
- run CI and the desktop release on ReviewOS ([ebf68b8](https://github.com/stacksjs/postline/commit/ebf68b8)) _(by Chris)_
- verify the canonical host, and the realtime route with it ([e01406e](https://github.com/stacksjs/postline/commit/e01406e)) _(by Chris Breuer)_
- deploy main to production ([ac1bcd8](https://github.com/stacksjs/postline/commit/ac1bcd8)) _(by Chris Breuer)_
- **stx**: add the pre-merge gate as a ratchet ([4282022](https://github.com/stacksjs/postline/commit/4282022)) _(by glennmichael123)_
- **buddy-bot**: add daily cleanup cron to workflow ([7ffe157](https://github.com/stacksjs/postline/commit/7ffe157)) _(by Glenn Michael Torregosa)_
- **buddy-bot**: regenerate workflow from current template ([55f08a7](https://github.com/stacksjs/postline/commit/55f08a7)) _(by Glenn Michael Torregosa)_

## 🔧 Chores

- release v0.1.0 ([3683a28](https://github.com/stacksjs/postline/commit/3683a28)) _(by Chris)_
- **deploy**: move to the Postline host and turn automatic deploys off ([cf39763](https://github.com/stacksjs/postline/commit/cf39763)) _(by Chris)_
- **deps**: upgrade Stacks to 0.75.599, and fix what the upgrade surfaced ([77253c2](https://github.com/stacksjs/postline/commit/77253c2)) _(by Chris)_
- **social**: stop offering facebook and tiktok, which have no driver ([f2a1de2](https://github.com/stacksjs/postline/commit/f2a1de2)) _(by glennmichael123)_
- **stx**: suppress the justified DOM-guard violations, leave the rest warning ([01d8cb3](https://github.com/stacksjs/postline/commit/01d8cb3)) _(by glennmichael123)_ ([stacksjs/stx#2049](https://github.com/stacksjs/stx/issues/2049), [stacksjs/stx#2097](https://github.com/stacksjs/stx/issues/2097))
- **lint**: leave the vendored framework defaults to upstream ([65ef033](https://github.com/stacksjs/postline/commit/65ef033)) _(by Chris)_
- **deps**: upgrade Stacks to 0.75.87 ([968d74c](https://github.com/stacksjs/postline/commit/968d74c)) _(by Chris)_
- **deps**: ts-cloud 0.7.124 for declared unit priority ([b427bcb](https://github.com/stacksjs/postline/commit/b427bcb)) _(by Chris Breuer)_
- **deps**: close the render leak, and size main to its workload ([66cd78b](https://github.com/stacksjs/postline/commit/66cd78b)) _(by Chris Breuer)_
- **deps**: pin stx 0.2.180 for the transpiler-pool fix ([cac3037](https://github.com/stacksjs/postline/commit/cac3037)) _(by Chris Breuer)_
- **deploy**: pin ts-cloud 0.7.120, and give each site a memory ceiling ([ad608e0](https://github.com/stacksjs/postline/commit/ad608e0)) _(by Chris Breuer)_
- **deps**: stacks 0.70.294, which verifies the mail zone it publishes ([9206a8a](https://github.com/stacksjs/postline/commit/9206a8a)) _(by Chris Breuer)_
- **deps**: stacks 0.70.293, with the DMARC duplicate fix ([53dae1a](https://github.com/stacksjs/postline/commit/53dae1a)) _(by Chris Breuer)_
- **deps**: pull in the mail DNS fix (stacks 0.70.287) ([4113b5c](https://github.com/stacksjs/postline/commit/4113b5c)) _(by Chris Breuer)_
- **env**: set production mail credentials ([25124d1](https://github.com/stacksjs/postline/commit/25124d1)) _(by Chris Breuer)_
- **deps**: update Stacks to 0.70.255 ([4804d73](https://github.com/stacksjs/postline/commit/4804d73)) _(by Chris)_
- **deps**: add Stacks AI runtime ([d93f7dd](https://github.com/stacksjs/postline/commit/d93f7dd)) _(by Chris)_
- **framework**: refresh vendored Stacks defaults ([dd07aad](https://github.com/stacksjs/postline/commit/dd07aad)) _(by Chris)_
- **deps**: upgrade Stacks and add Lucide icons ([be37c77](https://github.com/stacksjs/postline/commit/be37c77)) _(by Chris)_
- **qa**: remove temporary screenshots ([34ab00a](https://github.com/stacksjs/postline/commit/34ab00a)) _(by Chris)_
- remove the scripts added by this migration ([6a75bd9](https://github.com/stacksjs/postline/commit/6a75bd9)) _(by glennmichael123)_ ([stacksjs/stacks#2206](https://github.com/stacksjs/stacks/issues/2206))
- wip ([6d4e25f](https://github.com/stacksjs/postline/commit/6d4e25f)) _(by Chris)_
- **deps**: move onto stx 0.2.152 ([5bc68f8](https://github.com/stacksjs/postline/commit/5bc68f8)) _(by glennmichael123)_
- **deps**: refresh the lockfile onto stacks 0.70.251 ([42e18fc](https://github.com/stacksjs/postline/commit/42e18fc)) _(by glennmichael123)_ ([stacksjs/stx#1793](https://github.com/stacksjs/stx/issues/1793))
- **deps**: move onto stacks 0.70.231 ([7795ace](https://github.com/stacksjs/postline/commit/7795ace)) _(by Chris)_
- **deps**: drop the bunfig override ([0e3bf8a](https://github.com/stacksjs/postline/commit/0e3bf8a)) _(by Chris)_
- **deps**: move onto stx 0.2.148 and bunfig 0.15.17 where possible ([56da0b4](https://github.com/stacksjs/postline/commit/56da0b4)) _(by Chris)_
- **deps**: refresh the lockfile onto stx 0.2.147 ([1f4324d](https://github.com/stacksjs/postline/commit/1f4324d)) _(by Chris)_
- **deps**: drop the Crosswind override ([18e1432](https://github.com/stacksjs/postline/commit/18e1432)) _(by Chris)_
- **scripts**: add a workspace account seeder ([fdd7bc5](https://github.com/stacksjs/postline/commit/fdd7bc5)) _(by glennmichael123)_
- **deps**: bump the stx toolchain to 0.2.119 ([d20654c](https://github.com/stacksjs/postline/commit/d20654c)) _(by glennmichael123)_
- wip ([c1af322](https://github.com/stacksjs/postline/commit/c1af322)) _(by glennmichael123)_
- **framework**: update Stacks to 0.70.217 ([3ec5778](https://github.com/stacksjs/postline/commit/3ec5778)) _(by Chris)_
- **framework**: update Stacks to 0.70.216 ([6e08b6b](https://github.com/stacksjs/postline/commit/6e08b6b)) _(by Chris)_
- **framework**: refresh npm-backed scaffolding ([737f66b](https://github.com/stacksjs/postline/commit/737f66b)) _(by Chris)_
- wip ([2f43855](https://github.com/stacksjs/postline/commit/2f43855)) _(by Chris)_
- update AI skills to latest upstream (93 → 105) ([e00270a](https://github.com/stacksjs/postline/commit/e00270a)) _(by glennmichael123)_
- **deps**: upgrade vendored Stacks framework to 0.70.163 (#29) ([790eac9](https://github.com/stacksjs/postline/commit/790eac9)) _(by Glenn Michael Torregosa)_ ([#29](https://github.com/stacksjs/postline/issues/29))
- upgrade vendored Stacks 0.70.45 → 0.70.162 ([e24cbdd](https://github.com/stacksjs/postline/commit/e24cbdd)) _(by glennmichael123)_ ([#25](https://github.com/stacksjs/postline/issues/25), [stacksjs/stacks#2072](https://github.com/stacksjs/stacks/issues/2072), [stacksjs/dtsx#3103](https://github.com/stacksjs/dtsx/issues/3103), [#1930](https://github.com/stacksjs/postline/issues/1930), [#1952](https://github.com/stacksjs/postline/issues/1952))
- adopt framework-as-dependencies (drop vendored storage/framework) ([20b17f4](https://github.com/stacksjs/postline/commit/20b17f4)) _(by glennmichael123)_
- wip ([17f479c](https://github.com/stacksjs/postline/commit/17f479c)) _(by Chris)_
- **deps**: bump @stacksjs/ts-cloud to ^0.7.26 ([9917932](https://github.com/stacksjs/postline/commit/9917932)) _(by Chris)_
- **deps**: declare bun ^1.3.14 in deps.yaml ([305aad4](https://github.com/stacksjs/postline/commit/305aad4)) _(by Chris)_
- drop redundant ts-cloud deps (transitive via the stacks meta) ([117c816](https://github.com/stacksjs/postline/commit/117c816)) _(by Chris)_
- make the bundled dashboard routes toggleable via config ([9b0853e](https://github.com/stacksjs/postline/commit/9b0853e)) _(by Chris)_
- **deps**: bump @stacksjs/bun-router to ^0.0.16 ([7705536](https://github.com/stacksjs/postline/commit/7705536)) _(by Chris)_
- **deps**: bump @stacksjs/rpx to ^0.11.13 ([74f24ab](https://github.com/stacksjs/postline/commit/74f24ab)) _(by Chris)_
- wip ([e92d764](https://github.com/stacksjs/postline/commit/e92d764)) _(by Chris)_
- **buddy**: bump @stacksjs/rpx to ^0.11.8 ([8638464](https://github.com/stacksjs/postline/commit/8638464)) _(by Chris)_
- wip ([1334358](https://github.com/stacksjs/postline/commit/1334358)) _(by Chris)_

## 🎉 Miscellaneous

- Revert "chore: release v0.1.0" ([0c837d6](https://github.com/stacksjs/postline/commit/0c837d6)) _(by Chris)_
- Merge fix/dark-toasts-and-load-spam: dark-mode QA fixes ([b1bc045](https://github.com/stacksjs/postline/commit/b1bc045)) _(by glennmichael123)_
- Merge refactor/crosswind-semantic-tokens: app views on semantic tokens ([e1ff08c](https://github.com/stacksjs/postline/commit/e1ff08c)) _(by glennmichael123)_
- Merge feat/landing-page: /welcome landing page ([00dec2a](https://github.com/stacksjs/postline/commit/00dec2a)) _(by glennmichael123)_
- Merge pull request #32 from stacksjs/chore/update-ai-skills ([e9cfee3](https://github.com/stacksjs/postline/commit/e9cfee3)) _(by Glenn Michael Torregosa)_ ([#32](https://github.com/stacksjs/postline/issues/32))
- Merge pull request #31 from stacksjs/fix/readiness-batch-1-feedback-timing ([64e430d](https://github.com/stacksjs/postline/commit/64e430d)) _(by Glenn Michael Torregosa)_ ([#31](https://github.com/stacksjs/postline/issues/31))
- Merge pull request #30 from stacksjs/feat/crosspost-media-and-token-refresh ([a86e36d](https://github.com/stacksjs/postline/commit/a86e36d)) _(by Glenn Michael Torregosa)_ ([#30](https://github.com/stacksjs/postline/issues/30))
- Merge pull request #28 from stacksjs/chore/upgrade-0.70.162 ([8553bd3](https://github.com/stacksjs/postline/commit/8553bd3)) _(by Glenn Michael Torregosa)_ ([#28](https://github.com/stacksjs/postline/issues/28))
- Merge pull request #27 from stacksjs/feat/dark-mode ([6a7b78b](https://github.com/stacksjs/postline/commit/6a7b78b)) _(by Glenn Michael Torregosa)_ ([#27](https://github.com/stacksjs/postline/issues/27))
- Merge pull request #26 from stacksjs/feat/mastodon-driver ([89c9705](https://github.com/stacksjs/postline/commit/89c9705)) _(by Glenn Michael Torregosa)_ ([#26](https://github.com/stacksjs/postline/issues/26))
- Merge pull request #24 from stacksjs/feat/bluesky-publish-hardening ([afd422a](https://github.com/stacksjs/postline/commit/afd422a)) _(by Glenn Michael Torregosa)_ ([#24](https://github.com/stacksjs/postline/issues/24), [#17](https://github.com/stacksjs/postline/issues/17))
- Merge pull request #23 from stacksjs/feat/queue-calendar ([f5b3733](https://github.com/stacksjs/postline/commit/f5b3733)) _(by Glenn Michael Torregosa)_ ([#23](https://github.com/stacksjs/postline/issues/23), [#20](https://github.com/stacksjs/postline/issues/20))
- Merge pull request #22 from stacksjs/feat/edit-queued-posts ([a124d8f](https://github.com/stacksjs/postline/commit/a124d8f)) _(by Glenn Michael Torregosa)_ ([#22](https://github.com/stacksjs/postline/issues/22), [#21](https://github.com/stacksjs/postline/issues/21))
- Merge pull request #16 from stacksjs/revert/framework-deps-migration ([8701fca](https://github.com/stacksjs/postline/commit/8701fca)) _(by Glenn Michael Torregosa)_ ([#16](https://github.com/stacksjs/postline/issues/16), [#15](https://github.com/stacksjs/postline/issues/15))
- Revert "Merge pull request #15 from stacksjs/chore/adopt-framework-deps" ([5218a19](https://github.com/stacksjs/postline/commit/5218a19)) _(by glennmichael123)_ ([#15](https://github.com/stacksjs/postline/issues/15))
- Merge pull request #15 from stacksjs/chore/adopt-framework-deps ([f606a34](https://github.com/stacksjs/postline/commit/f606a34)) _(by Glenn Michael Torregosa)_ ([#15](https://github.com/stacksjs/postline/issues/15))
- Merge pull request #13 from stacksjs/feat/queue-content ([975d6ca](https://github.com/stacksjs/postline/commit/975d6ca)) _(by Glenn Michael Torregosa)_ ([#13](https://github.com/stacksjs/postline/issues/13))
- Merge pull request #12 from stacksjs/feat/metrics-sync ([53a502e](https://github.com/stacksjs/postline/commit/53a502e)) _(by Glenn Michael Torregosa)_ ([#12](https://github.com/stacksjs/postline/issues/12))
- Merge pull request #11 from stacksjs/feat/auth ([723fe12](https://github.com/stacksjs/postline/commit/723fe12)) _(by Glenn Michael Torregosa)_ ([#11](https://github.com/stacksjs/postline/issues/11))
- Merge pull request #10 from stacksjs/feat/blog-longform ([0a3f643](https://github.com/stacksjs/postline/commit/0a3f643)) _(by Glenn Michael Torregosa)_ ([#10](https://github.com/stacksjs/postline/issues/10))
- Merge pull request #9 from stacksjs/feat/bluesky-publishing-v2 ([89861eb](https://github.com/stacksjs/postline/commit/89861eb)) _(by Glenn Michael Torregosa)_ ([#9](https://github.com/stacksjs/postline/issues/9))
- Merge pull request #8 from stacksjs/feat/ui-polish ([c77edd0](https://github.com/stacksjs/postline/commit/c77edd0)) _(by Glenn Michael Torregosa)_ ([#8](https://github.com/stacksjs/postline/issues/8))
- Merge pull request #4 from stacksjs/fix/rpx-https-deps ([b2e22d6](https://github.com/stacksjs/postline/commit/b2e22d6)) _(by Chris)_ ([#4](https://github.com/stacksjs/postline/issues/4))
- Merge pull request #3 from stacksjs/fix/buddy-dev-rpx-crash ([15f88ee](https://github.com/stacksjs/postline/commit/15f88ee)) _(by Chris)_ ([#3](https://github.com/stacksjs/postline/issues/3))
- Merge pull request #2 from stacksjs/fix/crosspost-ui-polish ([fdfec10](https://github.com/stacksjs/postline/commit/fdfec10)) _(by Chris)_ ([#2](https://github.com/stacksjs/postline/issues/2))
- Merge pull request #1 from stacksjs/feat/crosspost-linkedin-instagram ([e51256f](https://github.com/stacksjs/postline/commit/e51256f)) _(by Chris)_ ([#1](https://github.com/stacksjs/postline/issues/1))
- Upgrade Stacks framework to v0.70.44 ([ddab48f](https://github.com/stacksjs/postline/commit/ddab48f)) _(by Chris)_
- Enable Iconify utilities in Postline ([1d93939](https://github.com/stacksjs/postline/commit/1d93939)) _(by Chris)_
- Persist composer drafts across navigation ([2c31c8a](https://github.com/stacksjs/postline/commit/2c31c8a)) _(by Chris)_

## wip

- landing page — foundation + hero (Phases 0–1) ([964a8b8](https://github.com/stacksjs/postline/commit/964a8b8)) _(by glennmichael123)_

## Contributors

- _Chris_
- _Chris Breuer_
- _Glenn Michael Torregosa_
- _glennmichael123_
