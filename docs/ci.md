# CI and release checks

Postline's CI, desktop releases, and production deployments run on **GitHub Actions** (`.github/workflows/`).

| File | Runs |
|---|---|
| `.github/workflows/ci.yml` | lint, type checks, tests, desktop checks and builds, site builds and budgets including Lighthouse, and browser checks on pushes and pull requests to main |
| `.github/workflows/release.yml` | runs full CI on `v*` tags, builds/signs/notarizes the macOS DMG alongside slim Windows x64 and Linux x64 bundles, publishes the signed update feed, publishes Postline to the Pantry registry (`github.com/stacksjs/postline`), and publishes the GitHub release with auto-generated notes, attached section changelog, and signed multi-platform checksums via Pantry `v0.11.239` |
| `.github/workflows/deploy.yml` | deploys a passing `main` commit or rolls back Postline's production server on manual dispatch |
| `.github/workflows/container.yml` | builds the self-hosting Linux container image and verifies first run, scheduler health, and data retention |
| `.github/workflows/marketing-lighthouse.yml` | manually builds and audits the English marketing site with the same 95+ desktop and mobile Lighthouse thresholds as CI |

## Reading a run

```bash
gh run list --repo stacksjs/postline
```

```bash
gh run watch <run-id> --repo stacksjs/postline
```

```bash
gh workflow run ci.yml --repo stacksjs/postline --ref main
```

The `CI` job aggregates `lint`, `typecheck`, `test`, `desktop`, `site`, and `browser`. `scripts/publication-check.ts` reads the latest CI workflow for the exact main commit and checks the reusable CI job for the exact tagged release.

## Required repository secrets

- **Apple code signing & notarization**: `APPLE_APPLICATION_CERTIFICATE` (base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID`, `APP_STORE_CONNECT_PRIVATE_KEY`
- **Desktop update signing & feed storage**: `DESKTOP_UPDATE_PRIVATE_KEY` (matching `RELEASE_UPDATE_PUBLIC_KEY` in `config/desktop.ts`), `POSTLINE_UPDATES_ACCESS_KEY_ID`, `POSTLINE_UPDATES_SECRET_ACCESS_KEY`
- **Pantry binary registry**: `PANTRY_TOKEN` (scoped to `github.com/stacksjs/postline`)
- **Production deployment (`production` environment)**: `DEPLOY_SSH_PRIVATE_KEY`, `DOTENV_PRIVATE_KEY_PRODUCTION`, `HCLOUD_TOKEN`

GitHub releases use the built-in `GITHUB_TOKEN` with `contents: write`.

## Deploying the public site

```bash
gh workflow run deploy.yml --repo stacksjs/postline --ref main -f operation=deploy
```

This workflow checks the selected commit's GitHub Actions `CI` verdict before deploying. To restore the previous release, pass `-f operation=rollback`.
