---
title: "Secret scanning"
description: "Scan staged files, commits, or repositories for exposed credentials with Betterleaks and export findings as SARIF."
---

# Secret scanning

Secret scanning looks for credentials committed to a repository. Run it explicitly, from a git hook, or in CI:

```sh
bun run bun-revet-scanner scan --kind secrets
bun run bun-revet-scanner scan --kind secrets --changed main
```

## Targets

One target selector is allowed at a time:

- No selector: scan the whole repository root.
- `--changed <base>`: files changed since the merge-base of `<base>` and `HEAD`, excluding deleted files. `--changed-head <ref>` overrides the head (used by the pre-push hook).
- `--files <list>`: a newline-separated file list, for example `--files "$(printf 'src/a.ts\nsrc/b.ts')"`.
- `--staged`: the staged content from the Git index, materialized into a temporary snapshot so adapters scan exactly what would be committed.

If the selected target list is empty, the scan is a clean no-op and no adapter runs.

## Adapters

The default adapter is `betterleaks`. It runs a `dir` scan with SARIF reporting and parses the SARIF from stdout. Use `--download-binaries` to fetch enabled built-in scanners from pinned, checksum-verified releases. Without the flag, adapters use cached tools or `PATH`, and a missing CLI fails that adapter.

`kingfisher` and `trufflehog` also have built-in runners and are disabled by default. `--download-binaries` fetches these adapters when enabled. Kingfisher scans selected files without Git history, live credential validation, or update checks, and redacts secret values. TruffleHog scans the filesystem without live verification or update checks. Both parse SARIF and treat process errors or invalid reports as incomplete coverage. To run another tool, write a [custom adapter](../plugins.md#secret-scanning-adapters).

```toml
[secret_scanning]
policy = { mode = "fallback-tree", fatal_severities = ["malware", "critical", "high"], warn_severities = ["medium", "low"], tree = [{ id = "primary", adapters = ["betterleaks"], require = "all", on_failure = "apply_fail_mode" }] }

[secret_scanning.adapters.betterleaks]
enabled = true
timeout_ms = 10000
```

The default policy fails the scan on malware, critical, and high findings. `--fail-on-findings` (the default) and `--no-fail-on-findings` control whether fatal findings fail the command; an incomplete scan always fails.

Exclude paths with `exclude_paths` globs and suppress specific findings with `[[secret_scanning.ignores]]` entries (`rule_id` and/or `path` glob, mandatory `reason`) in `revet-scanner.toml`. The scanner applies both in its shared scan layer for every adapter; no betterleaks configuration file is needed. Suppressed findings are listed with their reason in the JSON output and excluded from SARIF and the failure decision. See [Configuration](../configuration.md#secret-scanning).

For large scans, adjust `timeout_ms` under the affected adapter.
An incomplete scan reports the adapter and the reason in the summary and the JSON `diagnostics` array.
A timeout includes the configured deadline. The scanner does not print the adapter error or source context.

## Output

`--format sarif|json|both` (default `both`) selects the output. SARIF with the default `sarif` format goes to stdout in agents and CI (`AI_AGENT=1` / `CI=true`) and in other noninteractive runs; only in an interactive terminal it is written to `.revet/sarif/secrets-<timestamp>.sarif`. `--output <path>` forces a path and is also honored by `--format json`, which emits a single valid JSON document containing the findings and scan metadata.

## Hooks

```sh
bun run bun-revet-scanner hook install --kind secrets --mode pre-commit
bun run bun-revet-scanner hook install --kind secrets --mode pre-push
```

The pre-commit hook scans staged files (`--staged`). The pre-push hook scans files changed since the merge-base with the push target (or the branch upstream when no push ref is available), falling back to a full scan. Hooks are marked as managed by the scanner and are never overwritten without consent; `hook uninstall` removes only a managed hook.

## GitHub Action

The reusable composite action at `action.yml` accepts `kind: secrets`:

```yaml
uses: mwillbanks/bun-revet-scanner@v0
with:
  kind: secrets
  base: main
  format: sarif
```

Inputs: `kind` (required, default `code`), `base` (omit for a full scan), `format` (`sarif` by default, or `json`/`both`), `fail-on-findings` (default `"true"`), `download-binaries` (default `"true"`; installs enabled built-ins), `upload-sarif` (default `"true"`), `annotate` (default `"true"`), and `allow-custom-adapters` (default `"false"`; enabled custom adapters are rejected unless it is `"true"`). The action writes the selected output to `revet-results.sarif`—SARIF with the `sarif`/`both` formats, or a JSON document with `format: json`. By default, it uploads `revet-results.sarif` to GitHub code scanning under the per-kind category `bun-revet-scanner-<kind>` for the `sarif`/`both` formats (skipped for `json`); grant `security-events: write` or the upload warns and continues without failing the job. `annotate` emits a GitHub workflow annotation per finding on pull requests/checks. Fatal findings still fail the job after upload and annotations (deferred fail).

See [Configuration](../configuration.md), [Code scanning](code.md), and [Plugins](../plugins.md).
