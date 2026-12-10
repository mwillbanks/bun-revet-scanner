# Installation

Use Bun 1.4.5.

## Add the package

```sh
bun add --dev @mwillbanks/bun-revet-scanner
bun run bun-revet-scanner init --dry-run
bun run bun-revet-scanner init
```

Choose the built-in adapters and policy at the prompts. For quorum, choose how many enabled providers must complete. Press Enter to keep the current choice. If you enable Socket, you can enter an optional API token at a hidden prompt. Press Enter to skip it without replacing any stored token. Review the preview before confirming. Run `--dry-run` to preview the current choices without prompts or writes. Install the package before configuring the hook.

The resulting Bun configuration contains:

```toml
[install.security]
scanner = "@mwillbanks/bun-revet-scanner"
```

The initializer writes the selected policy and adapter flags to `revet-scanner.toml`. It preserves unrelated values, comments, and any explicit fallback tree. If that tree requires an adapter you disable, choose another policy or edit the tree first. Use explicit TOML tables for the settings setup edits. The token goes to your system credential store through Bun.secrets. TOML stores only the key name. Setup keeps an existing Socket key name or uses `socket_token`. Setup does not install packages or replace another scanner.

## Optional telemetry and Agent Skills

Telemetry is off by default. Enable it during setup to enter an HTTPS OTLP collector. Disable it to stop exports without changing scanner decisions.

Bun Revet Scanner ships Agent Skills in its package without a runtime Intent dependency. If you opt into skills, setup installs TanStack Intent as a project development dependency after confirmation. It adds exact Bun Revet Scanner skill IDs to the Intent allowlist, preserves `intent.exclude`, and adds scoped guidance to `AGENTS.md` without installing editor hooks.

```sh
bun run bun-revet-scanner skills list
bun run bun-revet-scanner skills load @mwillbanks/bun-revet-scanner#configure-revet
```

Load the configuration skill for setup, or `@mwillbanks/bun-revet-scanner#troubleshoot-revet` for a failed install. Intent reads installed package metadata and skill text without running dependency code. Review the allowlist and exclusions when updating dependencies. Treat editor hooks as convenience, not a security boundary.

## Run the hook

```sh
bun install
```

A full install sends Bun's complete installation set through its scanner hook. Targeted add and update commands can send only the changed dependency closure.

## Scanning code and secrets

The scanner also ships `scan` and `hook` subcommands for code and secret security scanning. Install with the package, then run:

```sh
bun run bun-revet-scanner scan --kind code
bun run bun-revet-scanner scan --kind secrets --changed main
```

SARIF output defaults to stdout in agents and CI (`AI_AGENT=1` / `CI=true`) and in other noninteractive runs, otherwise — only in an interactive terminal — to `.revet/sarif/<kind>-<timestamp>.sarif`. Use `--output <path>` to force a path (also honored by `--format json`, which emits a single valid JSON document of findings and scan metadata), and `--download-binaries` to fetch pinned binaries (betterleaks, opengrep). `--kind deps` scans the project lockfile for dependency advisories.

Install a git hook for changed-files scans:

```sh
bun run bun-revet-scanner hook install --kind code --mode pre-commit
bun run bun-revet-scanner hook install --kind secrets --mode pre-push
```

## GitHub Action

A reusable composite action ships in the repository at `action.yml`. It checks out the repo, installs Bun, installs the action bundle's own dependencies under `$GITHUB_ACTION_PATH` with lifecycle scripts disabled (never the consuming repo's), fetches the `base` ref/history when `base` is set so a shallow checkout can resolve `main`, requests the pinned binaries by default (`download-binaries: "true"`, skipped when `revet-scanner.toml` enables only alternative/custom adapters), runs the scan with `$GITHUB_WORKSPACE` as the scan root, and writes the selected output to `revet-results.sarif` — SARIF with the default `sarif` format (and with `both`), or a JSON document with `format: json`:

```yaml
uses: mwillbanks/bun-revet-scanner@v0
with:
  kind: code
  base: main
  format: sarif
```

Uploading the SARIF file (the `sarif`/`both` formats) to code scanning or artifact storage is left to your workflow.

## Bun safeguards

Keep a minimum release age in `bunfig.toml`:

```toml
[install]
minimumReleaseAge = 86400
```

Use Bun's `trustedDependencies` for permitted lifecycle scripts. These installer safeguards are separate from vulnerability feeds.

## Command output

Use `--color=auto`, `--color=always`, or `--color=never`. Automatic color honors terminal detection and `NO_COLOR`. Use `--help` and `--version` for command details.

See [policy and CI](policy.md) before enabling the hook in automated installations.
