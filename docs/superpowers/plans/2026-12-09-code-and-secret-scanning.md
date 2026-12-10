# Code & Secret Scanning — Implementation Plan

Spec: `docs/superpowers/specs/2026-12-09-code-and-secret-scanning-design.md`
Date: 2026-12-09

## Goal

Add `secrets` and `code` check families to `bun-revet-scanner` (plus a `deps` output path),
run via a `scan` subcommand, emitting SARIF 2.1.0 (canonical) + normalized JSON, with changed-files
mode, a reusable GitHub Action, and pre-commit/pre-push hooks.

## Global Constraints

- Bun 1.4.5, Bun-native runtime. Run `bun ci`, `bun run format`, `bun run verify`.
- `AGENT=1 bun run test:unit` for focused tests; integration tests use
  `AGENT=1 bun run test:integration`.
- ≥95% line/function coverage for authored scanner code; deterministic unit tests with virtual
  clocks / deferred completion; real-server/process tests in the integration suite.
- Keep TLS checks in shared transport; provider code in workers does not own policy; no untrusted
  plugins; credentials/raw provider errors never in output.
- The documentation build must not import scanner runtime code.
- Do not publish, change repo settings, or deploy Pages without authorization.

## File Structure

New files:

- `apps/security-scanner/src/code-adapter.ts` — `CodeScanFinding`, `CodeScanInput`,
  `CodeScanResult`, `CodeScanContext`, `CodeScanAdapter`, severity normalization.
- `apps/security-scanner/src/sarif.ts` — SARIF 2.1.0 document construction from findings.
- `apps/security-scanner/src/code-adapters/betterleaks.ts` — betterleaks adapter.
- `apps/security-scanner/src/code-adapters/opengrep.ts` — opengrep adapter.
- `apps/security-scanner/src/binaries.ts` — per-platform cache dir, pinned versions, download +
  checksum verification.
- `apps/security-scanner/src/code-scan.ts` — per-kind orchestration: changed-files resolution,
  policy-tree evaluation, output formatting.
- `apps/security-scanner/src/hook.ts` — `hook install|uninstall` implementation.
- `action.yml` — reusable GitHub Action (repo root).

Modified:

- `apps/security-scanner/src/config.ts` — per-kind config sections + parsing + validation.
- `apps/security-scanner/src/cli.ts` — `scan` and `hook` subcommands.
- `apps/security-scanner/src/index.ts` — export scan helpers.
- `apps/security-scanner/README.md`, `apps/docs/content/*.md`, skills — docs.

Tests: `tests/sarif.test.ts`, `tests/code-adapter.test.ts`, `tests/config.test.ts` (extend),
`tests/binaries.test.ts`, `tests/code-adapters.test.ts`, `tests/code-scan.test.ts`,
`tests/deps-scan.test.ts`, `tests/hook.test.ts`, `tests/cli-scan.test.ts`,
`tests/code-scan.integration.test.ts`.

## Task 1: Code scan types + SARIF builder

**Files:** `src/code-adapter.ts` (new), `src/sarif.ts` (new), `tests/sarif.test.ts` (new),
`tests/code-adapter.test.ts` (new)

**Interfaces:**

```ts
// src/code-adapter.ts
export type CodeSeverity =
  "malware" | "critical" | "high" | "medium" | "low" | "unknown";
export interface CodeScanFinding {
  tool: string;
  ruleId: string;
  severity?: CodeSeverity;
  file: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  description: string;
  url?: string;
}
export interface CodeScanInput {
  repoRoot: string;
  files?: string[];
  signal: AbortSignal;
}
export interface CodeScanResult {
  findings: CodeScanFinding[];
  sarif: unknown;
  complete: boolean;
}
export interface CodeScanContext {
  options: Record<string, unknown>;
  // spawn: (argv, input) => Promise<{stdout, stderr, exitCode}> — injectable for tests
  spawn?: (
    argv: string[],
    input: { cwd?: string; signal?: AbortSignal },
  ) => Promise<{ stdout: string; stderr: string; exitCode: number }>;
}
export interface CodeScanAdapter {
  scan(
    input: CodeScanInput,
    context: CodeScanContext,
    signal: AbortSignal,
  ): Promise<CodeScanResult>;
}
export function normalizeSeverity(value: unknown): CodeSeverity;
```

```ts
// src/sarif.ts
export function findingsToSarifResult(
  findings: CodeScanFinding[],
  tool: { name: string; version: string },
): unknown;
```

**Tests (RED first):** `tests/sarif.test.ts` — `findingsToSarifResult` produces a valid SARIF 2.1.0
document (`version: "2.1.0"`, `runs[0].tool.driver` with name+version, one result per finding with
`ruleId`, `level`, `message.text`, `locations[0].physicalLocation` with `artifactLocation.uri` and
`region`), empty findings → empty results array. `tests/code-adapter.test.ts` — `normalizeSeverity`
maps `BLOCKER|CRITICAL|HIGH|MEDIUM|LOW|UNKNOWN|null` → `malware|critical|high|medium|low|unknown`
(matching the dependency scanner's `normalizeSeverity` behavior), and an unknown value → `unknown`.

**Commit:** `feat(code-scan): add code-scan types and SARIF builder`

## Task 2: Per-kind config sections

**Files:** `src/config.ts` (modify), `tests/config.test.ts` (extend)

**Interfaces:**

```ts
// new in src/config.ts
export interface SecretScanningConfig {
  policy: { mode: "fallback-tree"|"quorum"|"all-required"|"any"; quorum_min: number; fatal_severities: Severity[]; warn_severities: Severity[]; tree: Stage[] };
  adapters: { betterleaks?: ProviderConfig; kingfisher?: ProviderConfig; trufflehog?: ProviderConfig; custom: CustomProviderConfig[] };
}
export interface CodeScanningConfig { ... } // same for code_scanning with opengrep/semgrep/bearer/codex-security
// No standalone DEFAULT_SECRET_SCANNING / DEFAULT_CODE_SCANNING exports exist;
// the defaults live on DEFAULT_CONFIG (config.ts):
//   DEFAULT_CONFIG.secret_scanning: SecretScanningConfig // betterleaks default adapter
//   DEFAULT_CONFIG.code_scanning: CodeScanningConfig     // opengrep default adapter
export function codeScanningConfig(config: ScannerConfig, kind: "secrets"): SecretScanningConfig;
export function codeScanningConfig(config: ScannerConfig, kind: "code"): CodeScanningConfig;
```

- `parseConfig` gains optional `[secret_scanning]` / `[code_scanning]` tables. Same validation rules
  as the dependency scanner (stage references must be enabled adapters, no cycles, no duplicate
  stage ids, quorum reachable).
- Custom adapters use an array-of-tables `[[secret_scanning.adapters.custom]]` /
  `[[code_scanning.adapters.custom]]`, same shape as `[adapters.custom]`. Module paths starting with
  `.` resolve relative to the project root (same rule as the dependency scanner).
- Built-in adapter names are kind-scoped: secrets → `betterleaks|kingfisher|trufflehog`; code →
  `opengrep|semgrep|bearer|codex-security`.
- A `kind`-aware `enabledCodeAdapters(config, kind)` helper.

**Tests (RED first):** `tests/config.test.ts` additions — defaults from `DEFAULT_CONFIG.secret_scanning` / `DEFAULT_CONFIG.code_scanning`;
TOML with `[secret_scanning]` + `[[secret_scanning.adapters.custom]]` parses correctly; invalid
stage references throw; duplicate custom names throw; custom module path resolution; `codeScanningConfig`
returns the right section per kind.

**Commit:** `feat(config): add per-kind secret/code scanning sections`

## Task 3: Binaries — cache path, download, checksum

**Files:** `src/binaries.ts` (new), `tests/binaries.test.ts` (new)

**Interfaces:**

```ts
// src/binaries.ts
export interface BinarySpec { tool: string; version: string; url: string; sha256: string; }
export const PINNED_BINARIES: Record<string, BinarySpec>; // betterleaks v8.x, opengrep v1.x, (+ kingfisher/trufflehog/semgrep/bearer/codex-security with best-effort pinned entries)
export function cacheDir(env: Record<string, string|undefined> = process.env, platform: string = process.platform): string;
export function binaryPath(tool: string, env?: ..., platform?: ...): string | undefined; // null if not downloaded
export async function downloadBinary(tool: string, options: { fetch?: typeof fetch; cacheDir?: string; env?: ...; platform?: ... }): Promise<string>; // returns path; verifies sha256
```

- `cacheDir` resolution: Linux → `$XDG_CACHE_HOME/bun-revet-scanner` (default `~/.cache/...`);
  macOS → `~/Library/Caches/bun-revet-scanner` (respect XDG_CACHE_HOME if set);
  Windows → `%LOCALAPPDATA%\bun-revet-scanner` (respect XDG_CACHE_HOME if set).
- `downloadBinary`: fetch the pinned archive/binary for the host platform, extract to
  `<cache>/bin/<tool>/<version>/<tool>`, verify sha256 against the pinned checksum, error on
  mismatch. Platform mapping: darwin/linux/windows × x64/arm64.

**Tests (RED first):** `tests/binaries.test.ts` — `cacheDir` resolution per platform with injected
env (Linux default, Linux with XDG_CACHE_HOME, macOS default, macOS with XDG_CACHE_HOME, Windows
with LOCALAPPDATA, Windows with XDG_CACHE_HOME); `binaryPath` returns null when not downloaded;
`downloadBinary` with a mock fetch (returns fixture bytes) verifies sha256 and returns the path;
checksum mismatch throws; archive layout per platform.

**Commit:** `feat(binaries): pinned binary downloads with checksum verification`

## Task 4: Built-in adapters (betterleaks, opengrep)

**Files:** `src/code-adapters/betterleaks.ts` (new), `src/code-adapters/opengrep.ts` (new),
`tests/code-adapters.test.ts` (new)

**Interfaces:**

```ts
// src/code-adapters/betterleaks.ts
export const betterleaks: CodeScanAdapter = { scan: async (input, context, signal) => { ... } };
// src/code-adapters/opengrep.ts
export const opengrep: CodeScanAdapter = { scan: async (input, context, signal) => { ... } };
```

- Each adapter spawns the binary (injected `spawn` for tests, default `Bun.spawn`/`execFile`),
  passes `--repo <repoRoot>` / `--path <files...>` (verify per-tool flags; if unsupported, fall back
  to full scan + `complete: false` diagnostic).
- Parses SARIF from stdout, normalizes each result into a `CodeScanFinding` (tool name/version,
  ruleId, severity, file, line, column, endLine/endColumn, description, url).
- `complete: true` when the tool exited 0 (or only benign findings) and SARIF parsed;
  `complete: false` otherwise. Errors when the binary is missing.
- Custom adapter loading reuses the same interface: `loadCodeAdapter(name, kind)` in
  `src/code-adapters/index.ts` (new) returning the built-in or a custom module exporting
  `adapter`.

**Tests (RED first):** `tests/code-adapters.test.ts` — with a mock spawn injected, feed fixture SARIF
(a) valid single finding → normalized finding; (b) empty SARIF → empty findings + `complete: true`;
(c) binary missing → error; (d) changed-files path → argv contains `--path`/file list;
(e) non-zero exit → `complete: false`.

**Commit:** `feat(adapters): betterleaks and opengrep adapters`

## Task 5: Scan orchestration (changed-files, policy, output)

**Files:** `src/code-scan.ts` (new), `tests/code-scan.test.ts` (new)

**Interfaces:**

```ts
// src/code-scan.ts
export interface CodeScanOptions {
  kind: "secrets"|"code"|"deps";
  changedBase?: string;
  format: "sarif"|"json"|"both";
  output?: string;
  downloadBinaries?: boolean;
  failOnFindings?: boolean;
}
export interface CodeScanResult2 { // renamed: CodeScanOutput
  findings: CodeScanFinding[]; // or deps findings (see Task 7)
  sarif: unknown;
  complete: boolean;
  failOnFindings: boolean;
}
export async function resolveChangedFiles(repoRoot: string, base: string, git?: (args: string[]) => Promise<string>): Promise<string[]>;
export async function scanCode(kind: "secrets"|"code", input: CodeScanInput, config: ScannerConfig, deps?: {...}): Promise<CodeScanResult>;
export function formatOutput(result: CodeScanResult, context: { kind: "secrets"|"code"|"deps"; isCI: boolean; isAgent: boolean; interactive: boolean; output?: string }, format: "sarif"|"json"|"both"): { text: string; sarifOutput: string };
```

- `resolveChangedFiles`: `git diff --name-only <base>...HEAD` (merge-base), exclude deleted files
  (`--diff-filter=d`).
- `scanCode`: loads per-kind config; evaluates policy tree (same semantics as `scanPackages` —
  fallback-tree/quorum/all-required/any); runs each adapter via `WorkerRunner`-equivalent in-process
  runner (no worker for v1 — see ruling); normalizes findings; builds SARIF via `findingsToSarifResult`;
  respects `fail_mode` (open/closed) and `fail-on-findings` (fatal findings → exit 1).
- `formatOutput(result, context, format)` returns `{ text, sarifOutput }`: SARIF → stdout
  (agent/CI and other noninteractive runs) or path (interactive terminal default
  `.revet/sarif/<kind>-<timestamp>.sarif`, or `--output`); JSON → a single valid JSON document
  of findings and scan metadata, honoring `--output`; both → SARIF to its output plus the JSON
  document.

**Tests (RED first):** `tests/code-scan.test.ts` — `resolveChangedFiles` with a fixture git repo
(staged/unstaged/deleted files); `scanCode` policy evaluation (fallback-tree primary-failure→secondary,
all-required, quorum, any); output formatting per context (agent/CI → stdout, interactive → path,
`--output` forces path); `fail-on-findings` exit semantics.

**Commit:** `feat(scan): code/secret scan orchestration with policy and output`

## Task 6: CLI — `scan` and `hook` subcommands

**Files:** `src/cli.ts` (modify), `src/hook.ts` (new), `tests/cli-scan.test.ts` (new),
`tests/hook.test.ts` (new)

**Interfaces:**

```ts
// src/hook.ts
export function hookScript(
  kind: "secrets" | "code",
  mode: "pre-commit" | "pre-push",
): string; // shell script content
export function installHook(
  repoRoot: string,
  kind: "secrets" | "code",
  mode: "pre-commit" | "pre-push",
): string; // writes .git/hooks/<mode>, returns path; refuses to overwrite a non-revet hook
export function uninstallHook(
  repoRoot: string,
  kind: "secrets" | "code",
  mode: "pre-commit" | "pre-push",
): void;
```

- `scan` subcommand in `src/cli.ts`: parse args (`--kind`, `--changed`, `--format`, `--output`,
  `--download-binaries`, `--fail-on-findings|--no-fail-on-findings`), call `scanCode`/`scanDeps`,
  format output, return exit code.
- `hook` subcommand: `hook install --kind <kind> [--mode pre-commit|pre-push]` installs only the
  selected mode (default `pre-commit`); run it twice with each mode to install both hooks.
  `hook uninstall --kind <kind> [--mode ...]`.
- Pre-commit hook: `git diff --cached --name-only --diff-filter=d` → changed files; pre-push hook:
  `git diff --name-only <base>...HEAD` where `<base>` is the merge-base with the push target read
  from Git's pre-push stdin ref, falling back to the branch upstream (`@{upstream}`).
- Exit codes: 0 = clean/warn-only; 1 = fatal findings or coverage failure (fail-closed); 2 = usage error.

**Tests (RED first):** `tests/cli-scan.test.ts` — arg parsing (missing `--kind` → usage error;
`--kind deps|secrets|code` accepted; unknown flag → usage error); `tests/hook.test.ts` — `installHook`
writes a executable hook, refuses to overwrite a non-revet hook, `uninstallHook` removes it, hook
script contains `bun-revet-scanner scan --kind <kind> --changed ...`.

**Commit:** `feat(cli): scan and hook subcommands`

## Task 7: `deps` kind via `scan`

**Files:** `src/code-scan.ts` (extend), `tests/deps-scan.test.ts` (new)

**Interfaces:**

```ts
export async function scanDeps(
  input: { packages: ResolvedInput[] },
  config: ScannerConfig,
  deps?: ScanDependencies,
): Promise<{
  findings: CodeScanFinding[];
  sarif: unknown;
  complete: boolean;
  failOnFindings: boolean;
}>;
```

- Runs `scanPackages` (the existing dependency scanner), converts `Finding[]` → `CodeScanFinding[]`
  (ruleId = finding id, file = package name, severity preserved) and builds SARIF.

**Tests (RED first):** `tests/deps-scan.test.ts` — with a mock `runner`, feed a batch of packages,
verify `Finding[]` → normalized `CodeScanFinding[]` + SARIF + JSON document; coverage-failure case → `complete: false`.

**Commit:** `feat(scan): deps kind for the scan subcommand`

## Task 8: GitHub Action + docs

**Files:** `action.yml` (new, repo root), `apps/security-scanner/README.md` (modify),
`apps/docs/content/configuration.md` (modify), `apps/docs/content/setup.md` (modify),
`apps/security-scanner/skills/configure-revet/SKILL.md` + `references/configuration.md` (modify),
`apps/security-scanner/skills/troubleshoot-revet/SKILL.md` (modify),
`apps/docs/tests/docs.test.ts` (extend)

- `action.yml`: composite action — `actions/checkout@v4`, `oven-sh/setup-bun@v2`,
  `bun install --cwd "$GITHUB_ACTION_PATH" --ignore-scripts` (action bundle only, never the
  consuming repo), a guarded fetch of the `base` ref/history for shallow checkouts, then the
  action-path CLI (`bun "$GITHUB_ACTION_PATH/apps/security-scanner/src/cli.ts" scan ...`) run
  from `$GITHUB_WORKSPACE`. All inputs reach the shell only through the step `env:` block
  (quoted `"$INPUT_KIND"` etc.); add `--download-binaries` when that input is true (default)
  and the config is absent or mentions a default adapter (`betterleaks|opengrep`) — the CLI
  downloads by kind regardless of enabled adapters, so skip the flag when only
  alternative/custom adapters are enabled — `--changed` when base is set (normalizing
  `refs/heads/<branch>` to `<branch>`/`origin/<branch>`/`FETCH_HEAD` after fetching), and
  `--no-fail-on-findings` when fail-on-findings is not true.
  SARIF upload left to the consumer's workflow.
- README/docs: new `scan`/`hook` sections, `[secret_scanning]`/`[code_scanning]` config docs,
  SARIF output docs, hook docs, action usage.
- Skills: add scan/hook references; update troubleshooting with binary-download issues.

**Tests (RED first):** `apps/docs/tests/docs.test.ts` — verify docs contain `scan`,
`[secret_scanning]`, `[code_scanning]`, `action.yml` references.

**Commit:** `docs: add scan/hook/action documentation`

## Task 9: Integration test + full verify

**Files:** `tests/code-scan.integration.test.ts` (new)

**Tests (RED first):** `tests/code-scan.integration.test.ts` — real betterleaks invocation against a
fixture repo with a planted secret (skip if binary missing); real opengrep invocation against a
fixture repo (skip if binary missing); changed-files mode against a fixture repo with staged changes.

**Commit:** `test: integration coverage for code scanning`

**Verify:** `bun run verify` green; `bun run docs:build` green.

---

## Rulings (planned up front)

- Custom adapters use array-of-tables (`[[secret_scanning.adapters.custom]]`), matching the
  existing `[adapters.custom]` shape — the design doc's single-table sketch was illustrative.
- v1 runs code-scan adapters in-process (no `WorkerRunner` for code scans) — simpler, no new
  worker protocol; `WorkerRunner` stays for the dependency scanner. If worker isolation is wanted
  later, that's a separate change.
- v1 does not cache code-scan findings (files change constantly; subprocess invocation is fast).
- `--changed` uses merge-base semantics (`<base>...HEAD`). Pre-commit hook uses `--cached`.
- Binaries: `betterleaks` + `opengrep` pinned (full checksum table); `kingfisher`, `trufflehog`,
  `semgrep`, `bearer`, `codex-security` are selectable adapters with best-effort pinned checksums
  — if a checksum isn't available, the adapter still works when the binary is user-installed from
  PATH.
- `scan --kind deps` output is JSON/SARIF from the same `Finding[]` shape as the dependency
  scanner; severity mapping is the same as `findingsToAdvisories`.
- The `action.yml` uses `--output $GITHUB_WORKSPACE/revet-results.sarif` for every format: that
  file holds SARIF with the default `sarif` format (and with `both`), or a JSON document with
  `format: json`. The SARIF upload step (for the `sarif`/`both` formats) is the consumer's
  workflow's job.
