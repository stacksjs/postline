# Release checklist

Used for every release. Each step either passes or stops the release.

## Before

1. `main` is green on ReviewOS: lint, type check, tests, the compiled agent,
   the site build and the browser check. Look at the browser check's
   screenshots on the run, not just its status.
2. Locally, on the commit being released, make sure the checkout is clean.
   The publication check also rejects untracked files. Run the type check and
   app suite.

   ```bash
   bun run typecheck:app
   ```

   ```bash
   ./buddy test
   ```

   The suite includes the v0.1.1 upgrade test; if the database changed, add a
   row for the new shape to it.
3. Read the commits since the last tag. Anything that needs an owner to act
   (a new variable, a reconnect, a manual step) goes in docs/upgrading.md.

## Cutting it

4. After the owner approves the version, bump, tag and push it with the release script.

   ```bash
   bun run release:patch
   ```

   Use `release:minor` or `release:major` for the corresponding version change.
   The version tag starts the full ReviewOS CI workflow in its own queue.
   Wait for CI to pass on the tag's commit, then dispatch the release workflow
   with the approved version in place of `vX.Y.Z`.

   ```bash
   reviewos run release.yml --repo stacks/postline --ref main --input tag=vX.Y.Z --watch
   ```

   The workflow verifies the tag points to a commit from main and checks its
   CI verdict before building on the Mac runner.
   `buddy release:desktop` notarizes and staples the DMG, then publishes the
   signed stable update through the Postline feed. The Pantry action then
   verifies the notarized DMG, staples and publishes `Postline.app` to the
   Pantry binary registry (`github.com/stacksjs/postline`), and publishes the
   GitHub release with the DMG, notarized tarball, Pantry registry receipt,
   `checksums.txt`, `checksums.txt.sig`, and `release-manifest.json`.

   The runner's `DESKTOP_NOTARY_PROFILE` variable must name an approved
   notarytool Keychain profile. Its `postline-desktop-updates` Keychain
   service must hold `main`, `storage-access-key-id`, and
   `storage-secret-access-key`. The `main` key must match the public key in
   `config/desktop.ts`. The storage credential can publish to the private
   update bucket. The production feed uses its own read-only credential.

## Release from a replacement Mac

Use this procedure if the primary runner is unavailable. Start with a clean
checkout from GitHub on an Apple Silicon Mac. Use the approved Developer ID
identity, notarytool profile, and Postline Keychain entries listed above. Check
that no workflow is publishing this tag before starting.

Select a full Xcode installation so `xcrun --sdk macosx --show-sdk-path` and
`xcrun --find notarytool` both succeed. The current workflow uses Pantry to
install Bun 1.4.4, Git 2.53.0, CMake 4.5.0, Ninja 1.12.1, and rustup 1.29.0. Use
the pins from the workflow at the release commit.
[Release workflow](https://github.com/stacksjs/postline/blob/main/.reviewos/workflows/release.yml)

ClamAV compiles from source on a signed build. Install the pinned Rust toolchain
and put its real binaries on `PATH` before running the artifact command.

```bash
rustup toolchain install 1.98.1 --profile minimal
scanner_rust_bin=$(dirname "$(rustup which --toolchain 1.98.1 cargo)")
export PATH="$scanner_rust_bin:$PATH"
cargo --version
rustc --version
```

After the owner approves the tag and ReviewOS CI passes on its commit, build
the four release artifacts with the same command ReviewOS runs. Set
`DESKTOP_SIGNING_IDENTITY`, `DESKTOP_NOTARY_PROFILE` and
`POSTLINE_UPDATES_BUCKET` to the approved release settings. Use a new output
directory for each attempt.

```bash
git fetch --tags origin main
git switch --detach vX.Y.Z
bun scripts/desktop-release-assets.ts release vX.Y.Z "$HOME/postline-release-vX.Y.Z"
```

The command checks the tag against GitHub, confirms its commit is on main, and
requires that commit's ReviewOS verdict before installing the locked dependencies.
It checks the compiled agent, signs the app, notarizes and verifies the disk
image, publishes the signed stable update and verifies the resulting feed.

Publish the verified artifacts to GitHub with the approved Postline release
credential. Save the approved version’s section of `CHANGELOG.md` as the notes
file and pass it to the release command.

```bash
gh release create vX.Y.Z --repo stacksjs/postline --verify-tag --title vX.Y.Z \
  --notes-file /path/to/approved-release-notes.md \
  "$HOME/postline-release-vX.Y.Z/Postline-X.Y.Z-macos-arm64.dmg" \
  "$HOME/postline-release-vX.Y.Z/checksums.txt" \
  "$HOME/postline-release-vX.Y.Z/checksums.txt.sig" \
  "$HOME/postline-release-vX.Y.Z/release-manifest.json"
```

For a rehearsal, use `preview` in place of `release` in a clean checkout and
use a new preview output directory. This uses the same locked build, app signature,
disk image verification and signed checksums. Buddy's dry run keeps the signed
preview artifacts on the Mac.

## After

5. Download the DMG, `checksums.txt`, and `checksums.txt.sig` into one directory.
   Verify them with `bun scripts/release-checksums.ts verify /path/to/Postline.dmg`
   from a trusted Postline checkout. Install it on a Mac with an existing workspace.
   It opens, the data is
   there, and a scheduled post goes out with the window closed. Then run
   [the smoke test](smoke-test.md).
6. Open the download page and confirm its button names the new version.
7. If anything is wrong, say so on the release before fixing forward with a
   new patch release; a published version is never replaced.
