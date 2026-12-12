---
title: "Code scanning"
description: "Scan changed code with OpenGrep or another SAST adapter, set scan scope, and export SARIF findings to GitHub code scanning."
---

# Code scanning

Code scanning looks for security findings in source code, using the same scan command, policy model, and SARIF output as secret scanning:

```sh
bun run bun-revet-scanner scan --kind code
bun run bun-revet-scanner scan --kind code --changed main
bun run bun-revet-scanner scan --kind code --files "$(printf 'src/a.ts\nsrc/b.ts')"
```

## Targets

One target selector is allowed at a time:

- No selector: scan the whole repository root.
- `--changed <base>`: files changed since the merge-base of `<base>` and `HEAD`, excluding deleted files. `--changed-head <ref>` overrides the head (used by the pre-push hook).
- `--files <list>`: a newline-separated file list.
- `--staged`: the staged content from the Git index, materialized into a temporary snapshot so adapters scan exactly what would be committed.

If the selected target list is empty, the scan is a clean no-op and no adapter runs.

## Adapters

The default adapter is `opengrep`. It runs `opengrep scan --sarif` against the target and parses the SARIF from stdout; a non-zero tool exit means the run is incomplete even when SARIF was emitted. Use `--download-binaries` to fetch enabled built-in scanners; OpenGrep uses a pinned, checksum-verified binary. Without the flag, adapters use cached tools or `PATH`, and a missing CLI fails that adapter.

`semgrep`, `bearer`, and `codex-security` also have built-in runners and are disabled by default. `--download-binaries` installs enabled built-ins. Semgrep uses pinned uv and a managed Python environment; Codex Security uses a pinned npm package. Semgrep scans selected targets with its registry security rules and disables usage metrics. Bearer scans each selected file separately, combines findings, and skips version checks. Codex Security runs a headless, report-only scan, exports SARIF, and removes its temporary report directory. It requires the Codex Security CLI and credentials, sends source to its configured model provider, and may incur model charges. Its default timeout is ten minutes. A missing CLI, failed run, or invalid SARIF remains incomplete coverage. To run another tool, write a [custom adapter](../plugins.md#code-scanning-adapters).

```toml
[code_scanning]
policy = { mode = "fallback-tree", tree = [{ id = "primary", adapters = ["opengrep"], require = "all", on_failure = "apply_fail_mode" }] }

[code_scanning.adapters.opengrep]
enabled = true
timeout_ms = 30000
```

The default policy fails the scan on malware, critical, and high findings. `--fail-on-findings` (the default) and `--no-fail-on-findings` control whether fatal findings fail the command; an incomplete scan always fails.

Exclude paths with `exclude_paths` globs and suppress specific findings with `[[code_scanning.ignores]]` entries (`rule_id` and/or `path` glob, mandatory `reason`) in `revet-scanner.toml`. The scanner applies both in its shared scan layer for every code adapter. Suppressed findings are listed with their reason in the JSON output and excluded from SARIF and the failure decision. See [Configuration](../configuration.md#code-scanning).

## Output

`--format sarif|json|both` (default `both`) selects the output. SARIF with the default `sarif` format goes to stdout in agents and CI (`AI_AGENT=1` / `CI=true`) and in other noninteractive runs; only in an interactive terminal it is written to `.revet/sarif/code-<timestamp>.sarif`. `--output <path>` forces a path and is also honored by `--format json`, which emits a single valid JSON document containing the findings and scan metadata.

## Hooks

```sh
bun run bun-revet-scanner hook install --kind code --mode pre-commit
bun run bun-revet-scanner hook install --kind code --mode pre-push
```

The pre-commit hook scans staged files (`--staged`). The pre-push hook scans files changed since the merge-base with the push target (or the branch upstream when no push ref is available), falling back to a full scan. Hooks are marked as managed by the scanner and are never overwritten without consent; `hook uninstall` removes only a managed hook.

## GitHub Action

The reusable composite action at `action.yml` accepts `kind: code`:

```yaml
uses: mwillbanks/bun-revet-scanner@v0
with:
  kind: code
  base: main
  format: sarif
```

Inputs: `kind` (required, default `code`), `base` (omit for a full scan), `format` (`sarif` by default, or `json`/`both`), `fail-on-findings` (default `"true"`), `download-binaries` (default `"true"`; installs enabled built-ins), `upload-sarif` (default `"true"`), `annotate` (default `"true"`), and `allow-custom-adapters` (default `"false"`; enabled custom adapters are rejected unless it is `"true"`). The action writes the selected output to `revet-results.sarif`—SARIF with the `sarif`/`both` formats, or a JSON document with `format: json`. By default, it uploads `revet-results.sarif` to GitHub code scanning under the per-kind category `bun-revet-scanner-<kind>` for the `sarif`/`both` formats (skipped for `json`); grant `security-events: write` or the upload warns and continues without failing the job. `annotate` emits a GitHub workflow annotation per finding on pull requests/checks. Fatal findings still fail the job after upload and annotations (deferred fail).

See [Configuration](../configuration.md), [Secret scanning](secrets.md), and [Plugins](../plugins.md).
