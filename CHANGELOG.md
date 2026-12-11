# Changelog

Notable changes to the Bun Revet Scanner are documented here. Each published version has
[release notes](https://mwillbanks.github.io/bun-revet-scanner/releases/) with more detail
than the entries below.

## [Unreleased]

### Bug fixes

- Fix changed-file scans from shallow GitHub Action checkouts. Fetch full history when `base` is set.
  Recover shallow histories before merge-base resolution. Preserve the depth-one checkout for full scans.
  Pin nested actions to immutable commits and disable persisted checkout credentials.
  Use the trusted scanner configuration to prevent repository Bun preloads from executing.
  Reject executable custom adapters by default. Trusted workflows can explicitly enable them with `allow-custom-adapters`.
  Add Git-backed regression tests for branch names, full branch references, and commit references.

## [0.4.1] - 2026-12-11

### Bug fixes

- Fix `deps` scans on hoisted monorepos: `loadPackages` now derives each package's name
  and version from its resolved lockfile spec (`name@version` in `packages` value[0])
  instead of the lockfile key, which is an installation path. Nested entries
  (`@babel/core/semver` → `semver@6.3.2`) and npm aliases (`@typescript/old` →
  `typescript@6.0.3`) previously produced tarball URLs that 404'd, leaving those
  packages unverified and the deps scan permanently reporting incomplete coverage.
  Entries that resolve to the same real `name@version` are deduplicated; workspace,
  `file:`, and `link:` entries remain excluded.

## [0.4.0] - 2026-12-11

### Features

- Add config-file ignores for all scan kinds in `revet-scanner.toml`: `[[dependency_ignores]]`
  entries (package, optional advisory id/version, mandatory `reason`),
  `exclude_paths` globs, and `[[secret_scanning.ignores]]` / `[[code_scanning.ignores]]`
  entries (rule id and/or path, mandatory `reason`). Suppressed findings are excluded
  before severity, failure, and SARIF decisions and are reported with their reason and
  count in the JSON output.
- Raise timeout and worker limits (global and per-provider timeouts to ten minutes,
  `max_workers` validation maximum 64) and give package verification its own budget
  (`verification_timeout_ms`, default 60s; `verification_workers` and `max_workers`
  both default to the number of logical CPUs, capped at their validation maxima) so
  registry checks no longer consume the provider deadline on large lockfiles.

## [0.3.1] - 2026-12-11

### Bug fixes

- Fix OpenGrep scans with the pinned CLI and allow scans to run when the user's home directory cannot accept its default log.

### Improvements

- Improve project discovery with docs search and social metadata, an updated npm listing, and a shared README and social preview image.

## [0.3.0] - 2026-12-11

### Features

- Make the GitHub Action Marketplace-ready and useful by default: SARIF upload to code
  scanning (`upload-sarif` input, default `"true"`,
  per-kind category, warn-and-continue without `security-events: write`), per-finding PR
  annotations (`annotate` input via the new `scan --annotate`), and deferred job failure so
  fatal findings still fail after upload. SARIF rules carry `defaultConfiguration` levels,
  and empty scans emit valid per-adapter zero-result runs instead of invalid `runs: []`.

## [0.2.0] - 2026-12-10

### Features

- Document `--staged` index scanning in the shipped `configure-revet` skill, correcting the
  guidance that described `--files` as the staged-files option.
- Add code and secret scanning with SARIF 2.1.0 output: betterleaks and opengrep adapters
  by default (with selectable alternatives), per-kind `[secret_scanning]` and
  `[code_scanning]` config, new `scan` and `hook install|uninstall` subcommands, a `deps`
  kind for `scan`, and a reusable GitHub Action (#7).

### Fixes

- Fix release qualification to run under read-only permissions and gate publish and
  finalize on successful manual qualification (`659e4a9`, `5aaca97`).

### Internal

- Strengthen scanner coverage checks and report LCOV and JUnit results to Codecov through
  a separate OIDC job (#1).
- Upload Codecov reports only from pushes to `main` (#4).
- Configure Codecov project reporting for `main`, including the scanner component (#5).
- Complete the Codecov `main` reporting baseline with a bundled test preload and report
  verification script (#6).

## [0.1.0] - 2026-12-08

- Publish as `@mwillbanks/bun-revet-scanner` and ship versioned Agent Skills.
- Add native documentation with light and dark themes.
- Scan public npm dependencies during Bun installs with Socket, OSV, and npm advisories.
- Configure provider coverage, fallback, caching, and optional telemetry.
- Configure the installer hook with the interactive setup command.

[GitHub release](https://github.com/mwillbanks/bun-revet-scanner/releases/tag/bun-revet-scanner-v0.1.0)
