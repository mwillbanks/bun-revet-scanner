---
title: "Releases"
description: "Read Bun Revet Scanner release notes, feature updates, fixes, and compatibility changes."
---

# Releases

Version history, compatibility changes, and upgrade guidance for the Bun Revet Scanner.
The `CHANGELOG.md` in the repository carries one concise entry per change; this page
expands the unreleased entries with the detail needed to plan an upgrade. A push to
`main` republishes this page, so unreleased changes are visible here before they ship.

## [Unreleased]

## [0.7.1] - 2026-12-23

### Bug fixes

- Reuse the caller's Bun in installed-scanner mode and disable bundled Bun binary caching on every workflow trigger.
- Use repository-relative paths for full Betterleaks scans so the same ignore rules apply to full and changed-file scans.

## [0.7.0] - 2026-12-21

### Features

- Use Bun 1.5 for native CLI and library builds, linting, and optional dependency audits.

- Scan changed code in each outgoing commit with `--kind code --commits`, including changes removed before the final revision.

- Rebuild the documentation with Bun-native React and Fumadocs, optimize page metadata, add noninteractive setup, and enforce shared hk, Vale, and scanner checks with a seven-day package release age. The docs now provide focused tutorials, hook-manager recipes, theme switching, a GitHub link, a manifest, and searchable reference pages. The repository scans Bun installs, runs staged secrets and push-range code checks, and uploads SARIF from trusted main-branch CI jobs.
- Implement Kingfisher, TruffleHog, Semgrep, Bearer, and Codex Security adapters with runtime installation of enabled built-ins. Kingfisher and TruffleHog scan selected files without live secret validation. Semgrep uses registry security rules, Bearer combines per-file SARIF, and Codex Security exports SARIF from a private temporary report directory. Enabled built-ins download at runtime through the CLI or GitHub Action; Codex Security also requires credentials and sends source to its configured model provider.

### Bug fixes

- Report incomplete scans and adapter timeouts. Limit Betterleaks exceptions to a specific field with `match_key`, a rule ID, and a path.
- Keep full-repository security scans green by constructing test credentials at runtime and matching managed hook headers without a dynamic regular expression. Secret and code scanning remain enabled for all source and test files.

## [0.6.0] - 2026-12-12

### Features

- Add `scan --kind secrets --commits <base> [--commits-head <ref>]` to scan every outgoing commit, including secrets removed before the final revision.

The CLI resolves both references to commit IDs before invoking Betterleaks. It rejects incompatible file selectors and other enabled secret adapters.

## [0.5.0] - 2026-12-11

### Features

- Add `use-installed-scanner` to the GitHub Action to use a trusted, lockfile-pinned workspace CLI. See [installed-scanner setup](setup.md#use-the-installed-scanner) for checkout, install, and CLI compatibility requirements.

### Bug fixes

- Restore changed-file scans in the GitHub Action for shallow checkouts, and run the scan with the trusted scanner configuration so repository Bun preloads and enabled custom adapters cannot execute. Custom adapters are opt-in with `allow-custom-adapters: "true"`.

## [0.4.1] - 2026-12-11

### Bug fixes

- Fix `deps` scans on hoisted monorepos: `loadPackages` now derives each package's name
  and version from its resolved lockfile spec (`name@version` in `packages` value[0])
  instead of the lockfile key, which is an installation path. Nested entries
  (`@babel/core/semver` → `semver@6.3.2`) and npm aliases (`@typescript/old` →
  `typescript@6.0.3`) previously produced tarball URLs that 404'd, leaving those
  packages unverified and the deps scan permanently reporting incomplete coverage.
  Entries that resolve to the same real `name@version` are deduplicated; workspace,
  `file:`, and `link:` entries remain excluded. In detail: scoped resolved names are
  split at the last `@` (the coordinator's candidate dedupe by name+version is
  unchanged), and one consumer monorepo reported 228 of 1242 lockfile entries
  unverified—all nested or aliased—before this fix.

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
  (`verification_timeout_ms`, default 60 seconds; `verification_workers` and `max_workers`
  both default to the number of logical CPUs, capped at their validation maxima) so
  registry checks no longer consume the provider deadline on large lockfiles.
  The `global_timeout_ms` default (5 seconds) is unchanged; provider time now starts
  after verification instead of sharing its clock, and the two worker pools run
  sequentially so both defaults can track host parallelism.

## [0.3.1] - 2026-12-11

### Bug fixes

- Fix OpenGrep scans with the pinned CLI and allow scans to run when the user's home directory cannot accept its default log. The default OpenGrep timeout is now 30 seconds to allow for slower startup.

### Improvements

- Improve project discovery with docs search and social metadata, an updated npm listing, and a shared README and social preview image.
  The docs also provide canonical URLs, a sitemap, and a grouped Markdown index. The npm
  package links to the documentation and issue tracker.

## [0.3.0] - 2026-12-11

### Features

- Make the GitHub Action Marketplace-ready and useful by default: SARIF upload to code
  scanning (`upload-sarif` input, default `"true"`, per-kind category, warn-and-continue
  without `security-events: write`), per-finding PR annotations (`annotate` input via the
  new `scan --annotate`), and deferred job failure so fatal findings still fail after
  upload. SARIF rules carry `defaultConfiguration` levels, and empty scans emit valid
  per-adapter zero-result runs instead of invalid `runs: []`.

  In detail: the action description now fits the Marketplace limit. Upload runs under a
  per-kind category (`bun-revet-scanner-code`, `bun-revet-scanner-secrets`, or
  `bun-revet-scanner-deps`) for the `sarif`/`both` formats and needs `security-events:
write` in the consuming workflow; when it is missing the upload warns and the job
  continues instead of failing. Annotations emit one workflow command per finding so
  findings are pinned to lines on pull-request checks. The scan's exit code is captured,
  upload and annotations run first, and a final step restores the failure. Behind this,
  `scan --annotate` writes GitHub workflow commands to stderr so stdout stays a pure
  SARIF/JSON payload, and an empty scan (for example no changed files) emits its
  zero-result runs with the same tool identity as a real scan, so uploading clears stale
  alerts for that category.

## [0.2.0] - 2026-12-10

### Features

- Document `--staged` index scanning in the shipped `configure-revet` skill, correcting the
  guidance that described `--files` as the staged-files option.

  The skill now distinguishes an explicit `--files <list>` from `--staged`, which scans the
  index snapshot exactly as it would be committed.

- Add code and secret scanning with SARIF 2.1.0 output: betterleaks and opengrep adapters
  by default (with selectable alternatives), per-kind `[secret_scanning]` and
  `[code_scanning]` config, new `scan` and `hook install|uninstall` subcommands, a `deps`
  kind for `scan`, and a reusable GitHub Action (#7).

  Secret scanning defaults to the betterleaks adapter, with kingfisher and trufflehog
  selectable instead. Code scanning defaults to the opengrep adapter, with semgrep, bearer,
  and codex-security selectable instead. The new `scan` subcommand accepts `--kind
secrets|code|deps`, `--changed`, and `--files`, and emits SARIF 2.1.0 or JSON. The
  `hook install|uninstall` subcommands wire the scanner into installer hooks for each kind,
  and the reusable GitHub Action runs the same checks in CI. Configure each kind
  independently under `[secret_scanning]` and `[code_scanning]`.

### Fixes

- Fix release qualification to run under read-only permissions and gate publish and
  finalize on successful manual qualification (`659e4a9`, `5aaca97`).

  Qualification no longer reads the draft GitHub release through the API, so it runs with
  `contents: read`. The publish and finalize jobs now run only after qualification succeeds,
  and are skipped entirely on manual `qualify_only` runs.

### Internal

- Strengthen scanner coverage checks and report LCOV and JUnit results to Codecov through
  a separate OIDC job (#1).
- Upload Codecov reports only from pushes to `main` (#4).
- Configure Codecov project reporting for `main`, including the scanner component (#5).
- Complete the Codecov `main` reporting baseline with a bundled test preload and report
  verification script (#6).

  These changes tighten coverage enforcement for the scanner (including deadline cleanup
  and provider outcome paths) and keep Codecov reporting on the `main` baseline only, using
  OIDC uploads with informational project status.

## [0.1.0] - 2026-12-08

- Publish as `@mwillbanks/bun-revet-scanner` and ship versioned Agent Skills.
- Add native documentation with light and dark themes.
- Scan public npm dependencies during Bun installs with Socket, OSV, and npm advisories.
- Configure provider coverage, fallback, caching, and optional telemetry.
- Configure the installer hook with the interactive setup command.

[GitHub release](https://github.com/mwillbanks/bun-revet-scanner/releases/tag/bun-revet-scanner-v0.1.0)
