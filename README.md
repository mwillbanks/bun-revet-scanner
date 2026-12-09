# Bun Revet Scanner

<img src="apps/docs/src/logo.svg" alt="Bun Revet Scanner logo" width="156">

[![CI](https://github.com/mwillbanks/bun-revet-scanner/actions/workflows/ci.yml/badge.svg)](https://github.com/mwillbanks/bun-revet-scanner/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40mwillbanks%2Fbun-revet-scanner)](https://www.npmjs.com/package/@mwillbanks/bun-revet-scanner)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Documentation](https://img.shields.io/badge/docs-GitHub%20Pages-blue)](https://mwillbanks.github.io/bun-revet-scanner/)
[![Project coverage](https://codecov.io/gh/mwillbanks/bun-revet-scanner/branch/main/graph/badge.svg)](https://app.codecov.io/gh/mwillbanks/bun-revet-scanner/tree/main)
[![Documentation bundle size](https://codecov.io/gh/mwillbanks/bun-revet-scanner/branch/main/graph/bundle/docs-web/badge.svg)](https://app.codecov.io/gh/mwillbanks/bun-revet-scanner/bundles/main/docs-web)

Screen public npm dependencies before Bun installs them. By default, Socket scans first.
If Socket cannot provide full coverage, OSV and npm run in parallel. Either can satisfy
fallback coverage. Configure a different fallback tree or use quorum, all-required, or any-provider
mode to run your enabled adapters without a primary stage.

## Install

Use Bun 1.4.5. Add the package, then preview and apply the project configuration:

```sh
bun add -d @mwillbanks/bun-revet-scanner
bun run bun-revet-scanner init --dry-run
bun run bun-revet-scanner init
bun install
```

Choose enabled adapters and a policy in setup. The command saves your selections in
`revet-scanner.toml` without replacing unrelated settings, then configures `[install.security]`
in `bunfig.toml`. It does not install the scanner package or replace an existing scanner.

Setup also offers opt-in HTTPS OTLP telemetry and versioned TanStack Intent skills. Skills use
exact allowlist entries and respect existing exclusions. Setup installs Intent as a development
dependency only after you opt into skills and confirm.

## Configure

Use `revet-scanner.toml` or the `revetScanner` object in `package.json`. Environment overrides use
`REVET_SCANNER_*`. By default, incomplete provider coverage produces a diagnostic without hiding
known advisories. Set `fail_mode = "closed"` to require coverage. Bun stops for fatal advisories
and also stops for warn advisories in a noninteractive install.

Only eligible public npm coordinates go to providers. Keep Bun's minimum release age and
lifecycle-script trust settings enabled where appropriate. Telemetry is off unless configured.
For full configuration, see the [documentation](https://mwillbanks.github.io/bun-revet-scanner/).

## Development

Run `bun ci` and `bun run verify`. See [CONTRIBUTING.md](CONTRIBUTING.md) and
[SECURITY.md](SECURITY.md). The project is [MIT licensed](LICENSE).
