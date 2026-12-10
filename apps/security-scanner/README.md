# Bun Revet Scanner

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

## Scan

Run code, secret, or dependency scans directly from the CLI and export SARIF or a JSON document:

```sh
# Full code scan (default: opengrep)
bun run bun-revet-scanner scan --kind code

# Changed files only (merge-base semantics)
bun run bun-revet-scanner scan --kind secrets --changed main

# Explicit file list (used by pre-commit hooks)
bun run bun-revet-scanner scan --kind code --files "$(printf 'src/a.ts\nsrc/b.ts')"

# Dependency scan (reads the project lockfile)
bun run bun-revet-scanner scan --kind deps
```

Options:

- `--kind secrets|code|deps` — the scan kind (required).
- `--changed <base>` — scan only files changed since `<base>` (merge-base semantics, excludes deleted files).
- `--files <list>` — scan an explicit newline-separated file list (mutually exclusive with `--changed`).
- `--format sarif|json|both` — output format (default `both`).
- `--output <path>` — write SARIF (and the JSON document, with `--format json`) to `<path>` instead of stdout.
- `--download-binaries` — download pinned binaries (betterleaks, opengrep) before scanning.
- `--fail-on-findings` / `--no-fail-on-findings` — fail the command on fatal findings (default: fail).

`--format json` emits a single valid JSON document containing the findings and scan metadata; `--output` is honored for it and writes the document to that path instead of stdout. SARIF defaults to stdout in agents and CI (`AI_AGENT=1` / `CI=true`) and in other noninteractive runs, otherwise — only in an interactive terminal — to `.revet/sarif/<kind>-<timestamp>.sarif`. `--output` always forces a path.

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

Secrets adapters: `betterleaks` (default), `kingfisher`, `trufflehog`, `custom`. Code adapters: `opengrep` (default), `semgrep`, `bearer`, `codex-security`, `custom`. Custom adapters load from a module path and must export `{ adapter: { scan(...) } }`.

### Hooks

Install a git hook that runs the scan on changed files:

```sh
bun run bun-revet-scanner hook install --kind secrets --mode pre-commit
bun run bun-revet-scanner hook install --kind code --mode pre-push
bun run bun-revet-scanner hook uninstall --kind secrets --mode pre-commit
```

The pre-commit hook scans staged files; the pre-push hook reads the push target from Git's pre-push stdin ref and scans files changed since the merge-base with that target, falling back to the branch's upstream (`@{upstream}`) when no push ref is available. Hooks are marked as managed by the scanner and are never overwritten without consent.

## GitHub Action

A reusable composite action ships in this repository at `action.yml`. It checks out the repo, installs Bun, installs the action bundle's own dependencies under `$GITHUB_ACTION_PATH` with lifecycle scripts disabled (never the consuming repo's), fetches the `base` ref/history when `base` is set so shallow checkouts can resolve it, requests the pinned binaries by default (`download-binaries: "true"`, skipped when `revet-scanner.toml` enables only alternative/custom adapters), runs the scan with `$GITHUB_WORKSPACE` as the scan root, and writes the selected output to `revet-results.sarif` — SARIF with the default `sarif` format (and with `both`), or a JSON document with `format: json`:

```yaml
uses: mwillbanks/bun-revet-scanner@v0
with:
  kind: code
  base: main
  format: sarif
  fail-on-findings: "true"
```

Uploading the SARIF file (the `sarif`/`both` formats) to code scanning or artifact storage is left to your workflow.
