# Bun Revet Scanner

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

For agents and CI, run `init --yes --adapters socket,osv,npm --policy fallback-tree --secret-adapters betterleaks --code-adapters opengrep`. Use `--dry-run` for a noninteractive preview. See [hook-manager recipes](https://mwillbanks.github.io/bun-revet-scanner/hooks/).

Interactive setup asks for the dependency adapters (`socket`, `osv`, `npm`, `bun-audit`) and policy, whether to configure secret scanning ("Configure secret scanning?") and code scanning ("Configure code scanning?")—separately, with a built-in adapter selection for each—plus opt-in HTTPS OTLP telemetry and versioned TanStack Intent skills. The command saves your selections in `revet-scanner.toml` without replacing unrelated settings, then configures `[install.security]` in `bunfig.toml`. It does not install the scanner package or replace an existing scanner. Skills use exact allowlist entries and respect existing exclusions; setup installs Intent as a development dependency only after you opt into skills and confirm.

## Configure

Configuration lives in `revet-scanner.toml`, with per-kind sections `[secret_scanning]` and `[code_scanning]` for the secret and code adapters and policies. Settings from the `revetScanner` object in `package.json` provide defaults that `revet-scanner.toml` overrides; `REVET_SCANNER_*` environment variables override both for the settings they support (for example `REVET_SCANNER_FAIL_MODE`). By default, incomplete dependency-provider coverage produces a diagnostic without hiding known advisories; set `fail_mode = "closed"` to require coverage. Bun stops for fatal advisories and also stops for warn advisories in a noninteractive install.

Only eligible public npm coordinates go to dependency providers. Betterleaks, Kingfisher, TruffleHog, OpenGrep, and Bearer scan local files. Semgrep retrieves its default security rules from its registry; Codex Security sends source to its configured model provider when explicitly enabled and requires its CLI and credentials. Keep Bun's minimum release age and lifecycle-script trust settings enabled where appropriate. Telemetry is off unless configured. For full configuration, see the [documentation](https://mwillbanks.github.io/bun-revet-scanner/).

## Scan

Run code, secret, or dependency scans directly from the CLI and export SARIF or a JSON document:

```sh
# Full code scan (default: opengrep)
bun run bun-revet-scanner scan --kind code

# Changed files only (merge-base semantics)
bun run bun-revet-scanner scan --kind secrets --changed main

# Every commit since the remote base (catches secrets later removed)
bun run bun-revet-scanner scan --kind secrets --commits origin/main

# Explicit file list (used by pre-commit hooks)
bun run bun-revet-scanner scan --kind code --files "$(printf 'src/a.ts\nsrc/b.ts')"

# Staged content only
bun run bun-revet-scanner scan --kind secrets --staged

# Dependency scan (reads the project lockfile)
bun run bun-revet-scanner scan --kind deps
```

Options:

- `--kind secrets|code|deps`—the scan kind (required).
- `--changed <base>`—scan only files changed since `<base>` (merge-base semantics, excludes deleted files); `--changed-head <ref>` sets the diff head instead of `HEAD` and requires `--changed`.
- `--commits <base>`—scan every commit after `<base>` through `HEAD` for secrets with Betterleaks; `--commits-head <ref>` selects another head. Secret history requires Betterleaks as the only enabled secret adapter. For `--kind code`, use a full clone. Revet scans changed regular files from each commit in `<base>..<head>` against the current policy. It compares merges with each parent and skips deletions, symlinks, and submodules. Each finding includes the commit ID. History cannot combine with file selectors.
- `--files <list>`—scan an explicit newline-separated file list.
- `--staged`—scan the staged (index) content, materialized into a temporary snapshot. `--changed`, `--commits`, `--files`, and `--staged` are mutually exclusive and do not apply to `--kind deps`.
- `--format sarif|json|both`—output format (default `both`).
- `--output <path>`—write SARIF (and the JSON document, with `--format json`) to `<path>` instead of stdout.
- `--download-binaries`—download enabled built-in scanners before scanning; it is a no-op for `--kind deps`.
- `--fail-on-findings` / `--no-fail-on-findings`—fail the command on fatal findings (default: fail).
- `--no-custom-adapters`—reject enabled custom adapters.

`--format json` emits a single valid JSON document containing the findings and scan metadata; `--output` is honored for it and writes the document to that path instead of stdout. SARIF defaults to stdout in agents and CI (`AI_AGENT=1` / `CI=true`) and in other noninteractive runs, otherwise—only in an interactive terminal—to `.revet/sarif/<kind>-<timestamp>.sarif`. `--output` always forces a path.

### Secret and code scanning configuration

Per-kind adapter and policy configuration lives in `revet-scanner.toml` under `[secret_scanning]` and `[code_scanning]`:

```toml
[secret_scanning]
policy = { mode = "fallback-tree", tree = [{ id = "primary", adapters = ["betterleaks"], require = "all", on_failure = "apply_fail_mode" }] }

[secret_scanning.adapters.betterleaks]
enabled = true
timeout_ms = 10000

[secret_scanning.adapters.kingfisher]
enabled = false

[code_scanning]
policy = { mode = "fallback-tree", tree = [{ id = "primary", adapters = ["opengrep"], require = "all", on_failure = "apply_fail_mode" }] }

[code_scanning.adapters.opengrep]
enabled = true
timeout_ms = 10000
```

Secrets adapters: `betterleaks` (default), `kingfisher`, `trufflehog`, `custom`. Code adapters: `opengrep` (default), `semgrep`, `bearer`, `codex-security`, `custom`. All named alternatives have built-in runners. Use `--download-binaries` to install enabled built-ins, or provide CLIs on `PATH`. Custom adapters load from a module path and must export `{ adapter: { scan(...) } }`.

### Hooks

Install a git hook that runs the scan on staged or changed files:

```sh
bun run bun-revet-scanner hook install --kind secrets --mode pre-commit
bun run bun-revet-scanner hook install --kind code --mode pre-push
bun run bun-revet-scanner hook uninstall --kind secrets --mode pre-commit
```

The pre-commit hook scans the staged content (via `--staged`, so it sees exactly what would be committed). The pre-push hook reads each pushed ref from Git's pre-push stdin and scans the files being pushed: it diffs against the remote SHA being updated when one is present, otherwise against the merge-base with the remote ref, the pushed branch's upstream, or `HEAD`'s upstream, falling back to a full scan of the pushed ref when no base is available. Hooks are marked as managed by the scanner and are never overwritten without consent.

## GitHub Action

A reusable composite action ships in this repository at `action.yml`. It checks out the repo, installs Bun, installs the action bundle dependencies under `$GITHUB_ACTION_PATH` with lifecycle scripts disabled, and fetches full history when `base` is set. It downloads enabled built-in scanners by default (`download-binaries: "true"`), runs the scan with `$GITHUB_WORKSPACE` as the scan root, and writes the selected output to `revet-results.sarif`—SARIF with the default `sarif` format (and with `both`), or a JSON document with `format: json`:

```yaml
uses: mwillbanks/bun-revet-scanner@v0
with:
  kind: code
  base: main
  format: sarif
  fail-on-findings: "true"
```

By default (`upload-sarif: "true"`), the action uploads `revet-results.sarif` to GitHub code scanning under the per-kind category `bun-revet-scanner-<kind>` for the `sarif`/`both` formats (skipped for `json`); grant `security-events: write` or the upload warns and continues without failing the job. `annotate: "true"` (the default) emits a GitHub workflow annotation per finding on pull requests/checks. Fatal findings still fail the job after upload and annotations (deferred fail). The Action rejects enabled custom adapters by default and `allow-custom-adapters: "true"` opts in for trusted repository configs.

Set `use-installed-scanner: "true"` to use a compatible scanner already installed from your workspace-root lockfile. Check out the revision to scan and install dependencies with a trusted Bun config and `--frozen-lockfile --ignore-scripts` first. The action skips its own checkout and reads the scanned revision's `revet-scanner.toml`. Use this mode only if you trust the installed package and its dependencies. See [installed-scanner setup](https://mwillbanks.github.io/bun-revet-scanner/setup/#use-the-installed-scanner) for compatibility requirements.
