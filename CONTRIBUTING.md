# Contributing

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

For security concerns, do not open a public issue. Follow [SECURITY.md](SECURITY.md).
