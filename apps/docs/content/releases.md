# Releases

Version history, compatibility changes, and upgrade guidance for the Bun Revet Scanner.
The `CHANGELOG.md` in the repository carries one concise entry per change; this page
expands the unreleased entries with the detail needed to plan an upgrade. A push to
`main` republishes this page, so unreleased changes are visible here before they ship.

## [Unreleased]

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
