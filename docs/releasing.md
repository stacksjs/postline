# Release checklist

Used for every release. Each step either passes or stops the release.

## Before

1. `main` is green on GitHub Actions (`CI`: lint, type check, tests, the compiled agent, desktop bundle, site build/budgets, and browser checks).
2. Locally, on the commit being released, make sure the checkout is clean. `publication:check` rejects untracked files. Run the type check and test suite:

   ```bash
   bun run typecheck:app
   ./buddy test
   ```

   The suite includes the v0.1.1 upgrade test (`tests/unit/desktop-upgrade.test.ts`); if the database changed, assert the new tables/columns/indexes there.
3. Read the commits since the last tag. Anything that needs an owner to act (a new variable, a reconnect, a manual step) goes in `docs/upgrading.md`.

## Cutting it

4. Bump, tag, and push the approved version with the release script:

   ```bash
   bun run release:patch
   ```

   Use `release:minor` or `release:major` for the corresponding version change. `bun run release:*` runs `publication:check` against GitHub Actions `CI` on `HEAD` before bumping `package.json`, writing `CHANGELOG.md`, committing, tagging `vX.Y.Z`, and pushing to `origin/main`.

   Pushing the `vX.Y.Z` tag automatically triggers [`.github/workflows/release.yml`](https://github.com/stacksjs/postline/blob/main/.github/workflows/release.yml), which:
   - Runs full GitHub Actions `CI` on the tag commit.
   - Imports the Developer ID Application signing certificate through the pinned Pantry `v0.11.239` action (`apple-signing: 'true'`).
   - Builds, signs, notarizes, and staples `Postline-X.Y.Z-macos-arm64.dmg` via `scripts/desktop-release-assets.ts prepare` (`--prepare-only`) in parallel with slim `Postline-X.Y.Z-windows-x64.zip` and `Postline-X.Y.Z-linux-x64.tar.gz` bundles, retaining the DMG, signed `release-index.json`, update archive, manifest, and signed checksums as workflow artifacts before touching the live feed.
   - Verifies the retained artifact in a separate `feed` job and publishes the signed stable update feed idempotently via `./buddy release:desktop --publish-prepared`, then verifies the live feed against the approved version and commit.
   - Signs multi-platform SHA-256 checksums (`checksums.txt` and `checksums.txt.sig`) across macOS, Windows, and Linux bundles, publishes the verified stapled `Postline.app` from the same retained DMG to the Pantry binary registry (`github.com/stacksjs/postline`) via the Pantry action (`release-pantry: 'true'`), and generates release notes plus an attached `CHANGELOG-vX.Y.Z.md` section (`release-changelog: auto`, `release-attach-changelog: section`).
   - Publishes the GitHub release with `Postline-X.Y.Z-macos-arm64.dmg`, `Postline-X.Y.Z-windows-x64.zip`, `Postline-X.Y.Z-linux-x64.tar.gz`, `Postline-X.Y.Z-darwin-arm64.tar.gz`, `pantry-registry-receipt.json`, `CHANGELOG-vX.Y.Z.md`, `checksums.txt`, `checksums.txt.sig`, and `release-manifest.json`.

   Approved tags and manual retries share the stable release queue. GitHub runs
   one at a time so a second release cannot change the feed during publication.

   If the `feed` job or the Pantry/GitHub `publish` job fails after the notarized artifact is retained, use **Re-run failed jobs** on that GitHub Actions run while its `postline-desktop-vX.Y.Z` artifact is available, or dispatch `release.yml` with `-f tag=vX.Y.Z -f desktop_run_id=<run-id>`. The retry downloads the original notarized image, staged release index, and any preserved Pantry receipt/archive (`postline-pantry-vX.Y.Z`), rechecks the signed checksum, manifest, staple, and tag commit on `main`, verifies or completes the signed update feed idempotently, skips Pantry when its live metadata already matches the verified receipt for this DMG and commit, removes any incomplete starter uploads on GitHub, and uploads only missing GitHub release assets while refusing any SHA-256 mismatch against already-published files.

   You can also manually dispatch `release.yml` for an existing approved tag whose commit passed GitHub Actions `CI`:

   ```bash
   gh workflow run release.yml --repo stacksjs/postline --ref main -f tag=vX.Y.Z
   ```

## After

5. Download the DMG, `checksums.txt`, and `checksums.txt.sig` into one directory and verify them with `bun scripts/release-checksums.ts verify /path/to/Postline.dmg`. Install it on a Mac with an existing workspace and run [the smoke test](smoke-test.md).
6. Verify the Pantry registry metadata lists the new version (`https://registry.pantry.dev/binaries/github.com/stacksjs/postline/metadata.json`) and confirm the download page names the new version.
7. If anything is wrong, say so on the release before fixing forward with a new patch release; a published version is never replaced.
