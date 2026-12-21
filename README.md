![Bun Revet Scanner. Install-time dependency checks, secret and code scanning.](.github/social-preview.png)

# Bun Revet Scanner

[![CI](https://github.com/mwillbanks/bun-revet-scanner/actions/workflows/ci.yml/badge.svg)](https://github.com/mwillbanks/bun-revet-scanner/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40mwillbanks%2Fbun-revet-scanner)](https://www.npmjs.com/package/@mwillbanks/bun-revet-scanner)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Documentation](https://img.shields.io/badge/docs-GitHub%20Pages-blue)](https://mwillbanks.github.io/bun-revet-scanner/)
[![Project coverage](https://codecov.io/gh/mwillbanks/bun-revet-scanner/branch/main/graph/badge.svg)](https://app.codecov.io/gh/mwillbanks/bun-revet-scanner/tree/main)
[![Documentation bundle size](https://codecov.io/gh/mwillbanks/bun-revet-scanner/bundles/main/docs-web/badge.svg)](https://app.codecov.io/gh/mwillbanks/bun-revet-scanner/bundles/main/docs-web)

Bun Revet Scanner checks npm dependencies during Bun installs and scans repositories for exposed secrets and code security findings. All three scanners share one configuration file, policy model, and SARIF output.

Dependency scanning runs at Bun install time: by default Socket scans first, and if Socket cannot provide full coverage, OSV and npm run in parallel, either of which can satisfy fallback coverage (or configure a different fallback tree, quorum, all-required, or any-provider mode). Secret scanning (`scan --kind secrets`, `betterleaks` by default, with `kingfisher` and `trufflehog` as alternatives) and code scanning (`scan --kind code`, `opengrep` by default, with `semgrep`, `bearer`, and `codex-security` as alternatives) run from the CLI, from git hooks, or in CI via the GitHub Action, and emit SARIF (with a JSON document alongside it).

[Documentation](https://mwillbanks.github.io/bun-revet-scanner/) · [npm package](https://www.npmjs.com/package/@mwillbanks/bun-revet-scanner) · [Agent documentation index](https://mwillbanks.github.io/bun-revet-scanner/llms.txt)

## Install

Use Bun 1.5.0. Add the package, then preview and apply the project configuration:

```sh
bun add -d @mwillbanks/bun-revet-scanner
bun run bun-revet-scanner init --dry-run
bun run bun-revet-scanner init
bun install
```

For noninteractive setup, use `init --yes --adapters socket,osv,npm --policy fallback-tree --secret-adapters betterleaks --code-adapters opengrep`; `--dry-run` previews the same choices. See the [setup guide](https://mwillbanks.github.io/bun-revet-scanner/setup/) and [hook-manager recipes](https://mwillbanks.github.io/bun-revet-scanner/hooks/).

Interactive setup asks for the dependency adapters (`socket`, `osv`, `npm`, `bun-audit`) and policy, whether to configure secret scanning ("Configure secret scanning?") and code scanning ("Configure code scanning?")—separately, with a built-in adapter selection for each—plus opt-in HTTPS OTLP telemetry and versioned TanStack Intent skills. The command saves your selections in `revet-scanner.toml` without replacing unrelated settings, then configures `[install.security]` in `bunfig.toml`. It does not install the scanner package or replace an existing scanner. Skills use exact allowlist entries and respect existing exclusions; setup installs Intent as a development dependency only after you opt into skills and confirm.

## Scan secrets and code

Run a scan directly from the CLI:

```sh
# Full scans (defaults: betterleaks for secrets, opengrep for code)
bun run bun-revet-scanner scan --kind secrets
bun run bun-revet-scanner scan --kind code

# Changed files only (merge-base semantics)
bun run bun-revet-scanner scan --kind secrets --changed main

# Explicit or staged files
bun run bun-revet-scanner scan --kind code --files "$(printf 'src/a.ts\nsrc/b.ts')"
bun run bun-revet-scanner scan --kind code --staged

# Dependency scan against the project lockfile
bun run bun-revet-scanner scan --kind deps
```

Options:

- `--kind secrets|code|deps`—the scan kind (required).
- `--changed <base>` (optionally `--changed-head <ref>`)—scan only files changed since `<base>`; `--files <list>` scans an explicit newline-separated list; `--staged` scans the staged content. These three are mutually exclusive and do not apply to `--kind deps`.
- `--format sarif|json|both`—output format (default `both`). `--format json` emits a single valid JSON document with the findings and scan metadata.
- `--output <path>`—write the SARIF (or, with `--format json`, the JSON document) to `<path>` instead of stdout.
- `--download-binaries`—download the pinned default binary for the kind (`betterleaks` for secrets, `opengrep` for code) before scanning.
- `--fail-on-findings` / `--no-fail-on-findings`—fail the command on fatal findings (default: fail).
- `--no-custom-adapters`—reject enabled custom adapters.

Install a git hook that scans staged files on commit or changed files on push:

```sh
bun run bun-revet-scanner hook install --kind secrets --mode pre-commit
bun run bun-revet-scanner hook install --kind code --mode pre-push
bun run bun-revet-scanner hook uninstall --kind secrets --mode pre-commit
```

Run the same scans in CI with the composite GitHub Action in `action.yml`:

```yaml
uses: mwillbanks/bun-revet-scanner@v0
with:
  kind: code
  base: main
  format: sarif
```

The action checks out full history when `base` is set (depth 1 otherwise) and fetches/unshallows the `base` ref in the scan step when needed, so changed-files mode can resolve the merge-base from a shallow checkout; it writes the selected output to `revet-results.sarif`—SARIF with the default `sarif` format (and with `both`), or a JSON document with `format: json`. By default (`upload-sarif: "true"`), it uploads `revet-results.sarif` to GitHub code scanning under the per-kind category `bun-revet-scanner-<kind>` for the `sarif`/`both` formats (skipped for `json`); grant `security-events: write` or the upload warns and continues without failing the job. `annotate: "true"` (the default) emits a GitHub workflow annotation per finding on pull requests/checks. Fatal findings still fail the job after upload and annotations (deferred fail).

Set `use-installed-scanner: "true"` to use a compatible scanner already installed from your workspace-root lockfile. Check out the revision to scan and install dependencies with a trusted Bun config and `--frozen-lockfile --ignore-scripts` first. The action skips its own checkout and reads the scanned revision's `revet-scanner.toml`. Use this mode only if you trust the installed package and its dependencies. See [installed-scanner setup](https://mwillbanks.github.io/bun-revet-scanner/setup/#use-the-installed-scanner) for compatibility requirements.

## Configure

Configuration lives in `revet-scanner.toml`, with per-kind sections `[secret_scanning]` and `[code_scanning]` for the secret and code adapters and policies. Settings from the `revetScanner` object in `package.json` provide defaults that `revet-scanner.toml` overrides; `REVET_SCANNER_*` environment variables override both for the settings they support (for example `REVET_SCANNER_FAIL_MODE`). By default, incomplete dependency-provider coverage produces a diagnostic without hiding known advisories; set `fail_mode = "closed"` to require coverage. Bun stops for fatal advisories and also stops for warn advisories in a noninteractive install.

All scan kinds accept ignores in the same file, each with a mandatory human `reason`: `[[dependency_ignores]]` entries (package, optional advisory `id`/`version`) for dependencies, and `exclude_paths` globs plus `[[secret_scanning.ignores]]` / `[[code_scanning.ignores]]` entries (`rule_id` and/or `path`) for secrets and code. Suppressed findings are reported with their reason in the JSON output and count. Timeouts scale to large lockfiles: verify packages on their own budget (`verification_timeout_ms`, `verification_workers`) so registry checks never consume the provider deadline (`global_timeout_ms` and per-adapter `timeout_ms`, up to ten minutes). `verification_workers` and `max_workers` default to the number of logical CPUs.

```toml
[[dependency_ignores]]
package = "lodash"
id = "GHSA-r5fr-rjxr-66jc"
reason = "Replaced by lodash-es; removal tracked in the cleanup ticket."

[secret_scanning]
exclude_paths = ["**/tests/**", "**/*.test.ts"]
```

Only eligible public npm coordinates go to dependency providers. Secret and code scans run locally; the only output that leaves your machine is the SARIF or JSON report you choose to publish. Keep Bun's minimum release age and lifecycle-script trust settings enabled where appropriate. Telemetry is off unless configured. For full configuration, see the [documentation](https://mwillbanks.github.io/bun-revet-scanner/).

## Development

Run `bun ci` and `bun run verify`. See [CONTRIBUTING.md](CONTRIBUTING.md) and
[SECURITY.md](SECURITY.md). The project is [MIT licensed](LICENSE).
