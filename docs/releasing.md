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

   Set the ReviewOS `DESKTOP_SIGNING_IDENTITY` variable to the approved
   Developer ID identity and `DESKTOP_NOTARY_PROFILE` to the approved notarytool
   Keychain profile. The runner's `postline-desktop-updates` Keychain
   service must hold `main`, `storage-access-key-id`, and
   `storage-secret-access-key`. The `main` key must match the public key in
   `config/desktop.ts`. The storage credential can publish to the private
   update bucket. The production feed uses its own read-only credential.

## Release from a replacement Mac

If the primary runner is unavailable, register a replacement Apple Silicon
Mac with the same Postline job labels and provision its release Keychain.
Select full Xcode so `xcrun --sdk macosx --show-sdk-path` and
`xcrun --find notarytool` succeed. Check the replacement runner with a
main-branch CI run while the primary is offline. Follow the
[replacement runner setup](ci.md#bringing-up-a-replacement-mac-runner).

After the owner approves the tag and ReviewOS CI passes on its commit, check
that no run is publishing the tag. Dispatch the same Release workflow from
`main` using the command above. Confirm the Release job ran on the replacement,
then verify the GitHub attachments, Pantry receipt, and signed feed for the
approved version.

For a local build rehearsal, select full Xcode and install the Bun, Git,
CMake, Ninja, rustup, and Rust versions pinned in the
[Release workflow](https://github.com/stacksjs/postline/blob/main/.reviewos/workflows/release.yml).
Put the pinned Rust toolchain's binaries on `PATH` for the ClamAV build.
Use the approved Developer ID identity and update signing key in a clean
checkout of the version you want to build. The preview checks the locked
build, app signature, disk image, and signed checksums locally.

```bash
rustup toolchain install 1.98.1 --profile minimal
scanner_rust_bin=$(dirname "$(rustup which --toolchain 1.98.1 cargo)")
export PATH="$scanner_rust_bin:$PATH"
bun scripts/desktop-release-assets.ts preview vX.Y.Z "$HOME/postline-preview-vX.Y.Z"
```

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
