# Contributing

<!-- nav -->
[README](README.md) · [User guide](docs/user-guide.md) · [Using with Claude](docs/claude-guide.md) · [Command reference](docs/commands.md) · [Requirements](docs/requirements-specification.md) · [Changelog](CHANGELOG.md) · **Contributing** · [Security](SECURITY.md)
<!-- /nav -->

Thank you for helping improve AI QE Harness.

## Before starting

- Check existing issues and pull requests before opening a new one.
- For large changes, open an issue first to align on scope.
- Keep pull requests focused and include tests for behavior changes.

## Development

Requirements:

- Node.js 22.18 or newer
- npm

```sh
npm ci
npm run typecheck
npm test
npm run build
```

## Pull requests

- Follow existing TypeScript and test patterns.
- Do not commit secrets, credentials, generated reports, or local environment files.
- Run the smallest relevant tests and report broader test results.
- Update directly affected documentation and examples.
- Keep user-facing changes in the changelog.

## Releasing

Releases are published to npm as `@harshasuraweera/playwright-harness` by `.github/workflows/publish.yml`, using npm trusted publishing (no stored npm token) with provenance.

1. Bump `version` in `package.json` (`npm version <major|minor|patch> --no-git-tag-version`), add the release notes to `CHANGELOG.md`, and merge to `main` with CI green.
2. Create a GitHub release with the tag `v<version>` on `main`. Mark prereleases (`1.2.0-beta.1`) as such; they publish to the `next` dist-tag.
3. The publish job waits for a maintainer to approve the `npm` environment, checks the tag against `package.json`, runs the tests and publishes.

One-time setup, already done for this repository: the `npm` environment with required reviewers and a `v*` tag policy; the first version published with a temporary granular `NPM_TOKEN` environment secret; then on npmjs.com, Package settings > Trusted publishing > GitHub Actions with repository `harshasuraweera/playwright-harness`, workflow `publish.yml`, environment `npm` and `npm publish` allowed; finally the token deleted and publishing access set to "Require two-factor authentication and disallow tokens".

For security concerns, do not open a public issue. Follow [SECURITY.md](SECURITY.md).
