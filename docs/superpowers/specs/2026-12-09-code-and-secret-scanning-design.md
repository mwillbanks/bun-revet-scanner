# Code & Secret Scanning — Design

Date: 2026-12-09

## Intent

Add two new check families to `bun-revet-scanner` alongside the existing dependency scanner:

1. **Secret scanning** — find secrets/credentials in the repository.
2. **Code security** — SAST-style findings (vuln classes, dangerous patterns) in the repository.

These parallel GitHub Advanced Security (CodeQL + Secret Scanning) so the scanner can be used
the same way: locally (pre-commit/pre-push) and in CI (a reusable GitHub Action), with SARIF as
the canonical output for both.

## Goals

- Same adapter pattern as dependency scanning: pluggable adapters, policy tree, worker pool, cache.
- SARIF output as the interchange format; normalized JSON for agents alongside it.
- Changed-files mode for pre-commit/pre-push (`--changed <base>`).
- Reusable GitHub Action shipped in this repo.
- Custom adapters per kind, loaded from config.

## Non-goals / anti-goals

- Not a full replacement for GitHub Advanced Security or CodeQL itself.
- Not a hand-rolled in-process secret/code scanner (dropped — see Approaches).
- No in-process reimplementation of tool detection logic.
- No publishing, changing repo settings, or deploying Pages without authorization.

## Constraints

- Bun-native, Bun 1.4.5. Keep runtime Bun-native.
- The installer hook composes config, policy, cache, and worker execution. Provider code runs in
  workers and does not own policy. Keep TLS checks in shared transport and vendor worker guards.
- Do not run untrusted plugins. Keep credentials and raw provider errors out of output.
- Tests: ≥95% line/function coverage for authored scanner code; deterministic unit tests;
  real server/process tests in integration suite. `AGENT=1` prefix on test commands.
- The documentation build must not import scanner runtime code.

## Approaches considered

**A — external CLI adapters, SARIF in/out (picked).** All candidate tools (betterleaks, kingfisher,
trufflehog, opengrep, semgrep, Bearer) already emit SARIF natively. Each adapter spawns the tool
in a worker, hands it the target (repo or changed-file list), parses its SARIF, and normalizes it
into a shared `CodeScanFinding`/`CodeScanResult` shape. Reuses the policy/worker/cache machinery
almost untouched. Cons: binaries must exist on the machine (mitigated by opt-in download).

**B — pure-Bun in-process scanners.** Zero-dep regex/format detectors. Dropped: can't match tool
quality or SARIF fidelity, doesn't parallel GitHub Advanced Security.

**C — bake tools in as npm deps.** Single-binary download at install time. Dropped for v1 (binary
size, licensing, build pain); available as opt-in later.

## Architecture

### New top-level command

`bun-revet-scanner scan` subcommand, alongside the existing `init`. Signature:

```
bun-revet-scanner scan --kind deps|secrets|code [--changed <base-ref>]
                       [--format sarif|json|both] [--output <path>]
                       [--fail-on-findings|--no-fail-on-findings]
                       [--download-binaries]
```

- `--kind` is required. `deps` runs the existing dependency scanner (Socket/OSV/npm); `secrets`
  and `code` are the two new families.
- `--changed <base>` computes `git diff --name-only <base>...HEAD` (or `<base>`) and passes the
  changed file list to the adapter instead of the whole repo.
- `--format` controls output (default `both`? no — see Output).
- `--download-binaries` triggers the opt-in binary download; see Binaries.

### Adapters (per kind)

New adapter interface in `src/code-adapter.ts` (parallel to `src/adapter.ts`):

```ts
export interface CodeScanFinding {
  tool: string; // e.g. "betterleaks"
  ruleId: string; // e.g. "betterleaks:generic-api-key"
  severity?: "malware" | "critical" | "high" | "medium" | "low" | "unknown";
  file: string; // path relative to repo root
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  description: string;
  url?: string;
}

export interface CodeScanInput {
  repoRoot: string;
  files?: string[]; // changed files, or whole repo when omitted
  signal: AbortSignal;
}

export interface CodeScanResult {
  findings: CodeScanFinding[];
  sarif: unknown; // raw SARIF 2.1.0 document, or normalized
  complete: boolean; // adapter coverage
}

export interface CodeScanAdapter {
  scan(
    input: CodeScanInput,
    context: CodeScanContext,
    signal: AbortSignal,
  ): Promise<CodeScanResult>;
}
```

**Per-kind registries**:

- `secrets`: `betterleaks` (default), `kingfisher`, `trufflehog`, `custom`
- `code`: `opengrep` (default), `semgrep`, `bearer`, `codex-security`, `custom`

Custom adapters load from config (`[[secret_scanning.adapters.custom]]` / `[[code_scanning.adapters.custom]]`,
array-of-tables) as `name` + `module` + `options` — the same shape as the existing `[adapters.custom]`, but scoped per
kind. The custom module must export a `CodeScanAdapter` (or a default export shaped like one).

### Config

Two new config sections, each with its own policy tree (parallel to the dependency scanner's):

```toml
[secret_scanning]
policy = { mode = "fallback-tree", quorum_min = 1,
           fatal_severities = ["malware", "critical", "high"],
           warn_severities = ["medium", "low"],
           tree = [{ id = "primary", adapters = ["betterleaks"], require = "all", on_failure = "apply_fail_mode" }] }

[code_scanning]
policy = { mode = "fallback-tree", quorum_min = 1,
           fatal_severities = ["malware", "critical", "high"],
           warn_severities = ["medium", "low"],
           tree = [{ id = "primary", adapters = ["opengrep"], require = "all", on_failure = "apply_fail_mode" }] }

[secret_scanning.adapters.betterleaks]
enabled = true
timeout_ms = 10000

[[secret_scanning.adapters.custom]]
name = "my-secret-adapter"
module = "./tools/secret-adapter.ts"
options = {}
```

Same shape for `[[code_scanning.adapters.custom]]` and the other per-kind adapter tables. Adapters reuse the existing `ProviderConfig` shape
(`enabled`, `timeout_ms`, `batch_size`, `retries`). Fail mode and fail-on-findings semantics mirror
the dependency scanner (`fail_mode = "open" | "closed"`).

### Binaries

Two modes, both supported:

1. **User-installed** (default): adapter invokes the tool from `PATH`; error message if missing.
2. **Opt-in download** (`--download-binaries` or setup flag): download the pinned binary for the
   host platform (darwin/linux/windows, x64/arm64) into the per-platform cache directory:
   - Linux: `$XDG_CACHE_HOME/bun-revet-scanner` (default `~/.cache/bun-revet-scanner`)
   - macOS: `~/Library/Caches/bun-revet-scanner` (respect `XDG_CACHE_HOME` if set)
   - Windows: `%LOCALAPPDATA%\\bun-revet-scanner` (respect `XDG_CACHE_HOME` if set)

   Path shape: `<cache>/bin/<tool>/<version>/<tool>`. Verify checksum against the published
   release before use. Versions pinned in `src/binaries.ts` (e.g. `betterleaks v8.x`,
   `opengrep v1.x`). Checksums verified before use.

Downloads are explicit — never automatic on first `scan` invocation.

### SARIF output

SARIF 2.1.0 is canonical. The CLI writes it either to **stdout** or to a **path**:

- Default: stdout.
- Context-aware: `AI_AGENT=1` or `CI=true` → stdout, as do other noninteractive/piped runs.
- Otherwise (interactive terminal only): write to `.revet/sarif/<kind>-<timestamp>.sarif`
  and print a short summary to stdout.
- `--output <path>` forces a path and is honored by every format; `--format json` emits a single
  valid JSON document containing the findings and scan metadata (to stdout, or to `--output`);
  `--format both` writes SARIF to stdout/path plus that JSON document.

GitHub Actions consume stdout directly (`--format sarif` + redirect). Pre-commit hooks consume
the JSON document.

### Changed-files mode

`--changed <base-ref>`:

- Resolve `git diff --name-only <base-ref>` (or `<base-ref>...HEAD` for merge-base semantics; pick
  `<base-ref>...HEAD` — standard pre-commit/pre-push behavior).
- Exclude deleted files.
- Pass the list to each adapter; adapters scan only those files (betterleaks/opengrep support
  path filtering — verify per tool; if a tool can't filter, the adapter passes the list to the
  tool's file-list flag or falls back to full-repo scan with a diagnostic that changed-files
  filtering is unsupported for that tool).

### GitHub Action

Reusable action in `action.yml` at repo root (or `.github/actions/bun-revet-scanner/`):

```yaml
name: Bun Revet Scanner
description: Run secret and/or code security scans and emit SARIF
inputs:
  kind: { description: "deps, secrets, or code", required: true }
  base: { description: "base ref for changed-files scan", required: false }
  format: { description: "sarif or json or both", default: "sarif" }
  download-binaries:
    { description: "download pinned binaries", default: "true" }
  fail-on-findings:
    { description: "fail the step on findings", default: "true" }
runs:
  using: "composite"
  steps:
    - uses: actions/checkout@v4
    - uses: oven-sh/setup-bun@v2
    # Install the action bundle under $GITHUB_ACTION_PATH with lifecycle
    # scripts disabled; never install the consuming repo. Inputs reach the
    # shell only via the step env block (shown schematically below).
    - run: bun install --cwd "$GITHUB_ACTION_PATH" --ignore-scripts
    - env:
        {
          INPUT_KIND: "${{ inputs.kind }}",
          INPUT_BASE: "${{ inputs.base }}",
          INPUT_FORMAT: "${{ inputs.format }}",
          INPUT_FAIL_ON_FINDINGS: "${{ inputs.fail-on-findings }}",
          INPUT_DOWNLOAD_BINARIES: "${{ inputs.download-binaries }}",
        }
      run: |
        cd "$GITHUB_WORKSPACE"
        # fetch $INPUT_BASE history/ref if the shallow checkout lacks it
        args=(scan --kind "$INPUT_KIND" --format "$INPUT_FORMAT" --output "$GITHUB_WORKSPACE/revet-results.sarif")
        [ -n "$INPUT_BASE" ] && args+=(--changed "$INPUT_BASE")
        [ "$INPUT_DOWNLOAD_BINARIES" = "true" ] && args+=(--download-binaries)
        [ "$INPUT_FAIL_ON_FINDINGS" != "true" ] && args+=(--no-fail-on-findings)
        bun "$GITHUB_ACTION_PATH/apps/security-scanner/src/cli.ts" "${args[@]}"
```

The action bundles: checkout, Bun setup, `bun install --ignore-scripts` of the action bundle
under `$GITHUB_ACTION_PATH`, a guarded fetch of the `base` ref/history (so `base: main` resolves
from a shallow checkout), and the scan run from `$GITHUB_WORKSPACE` via the action-path CLI. The
SARIF upload step (e.g. `github/codeql-action/upload-sarif`) is **left to the consumer's
workflow** — the action emits the selected output to `revet-results.sarif` (SARIF with the
default `sarif` format and with `both`; a JSON document with `format: json`), and the consumer's
workflow uploads the SARIF file when the format produces one. The action
ships with relevant config (e.g. a minimal `revet-scanner.toml` snippet in the action's docs)
so it's installable on a repo.

### Pre-commit / pre-push hooks

`bun-revet-scanner hook install` installs only the selected mode (default `pre-commit`) and
requires `--kind` (`secrets` or `code`); pass `--mode pre-push` for the push hook, `--kind code`
for a code-scanning hook, or run both invocations to install both hooks:

```sh
bun-revet-scanner hook install --kind secrets --mode pre-commit
bun-revet-scanner hook install --kind secrets --mode pre-push
```

Each writes a `.git/hooks/<mode>` that runs a mode-specific scan — pre-commit scans the staged
files with `--staged`, while pre-push scans files changed since the push target with
`--changed <remoteref>` (`<remoteref>` is the remote ref/sha Git passes on pre-push stdin):

```sh
# pre-commit (.git/hooks/pre-commit)
bun-revet-scanner scan --kind secrets --staged
# pre-push (.git/hooks/pre-push)
bun-revet-scanner scan --kind secrets --changed <remoteref>
```

For pre-commit, changed-files = staged files (`git diff --cached --name-only`); for pre-push,
the hook reads the push target from Git's pre-push stdin ref and changed-files = commits since
the merge-base with that target, falling back to the branch upstream (`@{upstream}`) when no
push ref is available. Hooks fail the commit/push on fatal findings per policy.

### Testing

- Unit tests (deterministic, virtual clocks): config parsing, changed-files resolution, SARIF
  normalization, binary-cache path resolution, policy evaluation, adapter registry, hook
  installation.
- Integration tests (real server/process): betterleaks/opengrep invocation against fixture repos,
  SARIF output shape, download path (mocked HTTP or real small binary).
- Changed-files mode: fixture repo with staged/unstaged changes.
- Coverage ≥95% on authored scanner code.
- `AGENT=1 bun run test:unit` for focused runs.

## What's left to the builder

- Exact binary download mechanism (platform detection, checksum source, per-OS cache path).
- Exact SARIF normalization edge cases (severity mapping per tool).
- Exact GitHub Action YAML.
- Exact hook script content.
- Docs updates (`docs/content/*.md`, README).
- Skills (configure-revet, troubleshoot-revet) updates.

## Approval

Awaiting human approval before any implementation.
