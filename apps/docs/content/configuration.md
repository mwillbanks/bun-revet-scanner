---
title: "Configuration"
description: "Reference revet-scanner.toml, CLI flags, package settings, and environment variables for Bun dependency, secret, and code scans."
---

# Configuration

Configure Bun Revet Scanner in `revet-scanner.toml` or the `revetScanner` object in `package.json`. Do not store tokens in either file.

## Precedence

Settings resolve in this order, lowest to highest:

1. Built-in defaults.
2. The `revetScanner` object in `package.json`.
3. `revet-scanner.toml`.
4. `REVET_SCANNER_*` environment variables.

Named settings merge across layers; arrays replace. Only six environment variables are supported—`REVET_SCANNER_FAIL_MODE`, `REVET_SCANNER_GLOBAL_TIMEOUT_MS`, `REVET_SCANNER_VERIFICATION_TIMEOUT_MS`, `REVET_SCANNER_VERIFICATION_WORKERS`, `REVET_SCANNER_CACHE_TTL_SECONDS`, and `REVET_SCANNER_MAX_WORKERS`—and any other `REVET_SCANNER_*` variable stops startup as an unknown override. Invalid configuration stops startup; it is not a provider outage.

The initializer accepts command flags for initialization only. They do not become hidden overrides for later installs. Interactive `init` requires both stdin and stdout to be TTYs; in a pipe or other non-terminal run it fails without prompting or writing files. Preview with `init --dry-run` or edit `revet-scanner.toml` directly.

## Dependency policy

The default fallback tree runs Socket first. If Socket cannot provide full coverage, OSV and npm run together. Either can satisfy fallback coverage. Provider requests, retries, and fallback stages share the global deadline (five seconds by default, up to ten minutes). Package verification runs before the providers on its own budget—`verification_timeout_ms` (60 seconds by default) and `verification_workers` (defaults to the number of logical CPUs)—so registry checks never consume provider time. `max_workers` also defaults to the number of logical CPUs. Both defaults are capped by their validation maxima (`verification_workers` at 128, `max_workers` at 64). Verification finishes before any provider request starts, so the two pools never run at the same time. Raise the global deadline and provider `timeout_ms` values for large lockfiles. Successful OSV and npm results have a six-hour cache lifetime. Telemetry is disabled.

Setup writes your selected adapter flags and policy as active TOML settings. To define an explicit fallback tree, list all stages you want to use because the array replaces the default tree. When no explicit tree is given and the default first-stage adapter is disabled, the tree is rebuilt from the enabled adapters (the first as primary, the rest as a fallback stage).

```toml
fail_mode = "open"
global_timeout_ms = 5000
verification_timeout_ms = 60000
# verification_workers and max_workers default to the number of logical CPUs
cache_ttl_seconds = 21600

[policy]
mode = "fallback-tree"
quorum_min = 2
fatal_severities = ["critical", "malware"]
warn_severities = ["high", "medium", "unknown"]

[[policy.tree]]
id = "primary"
adapters = ["socket"]
on_failure = "fallback_to:secondary"

[[policy.tree]]
id = "secondary"
adapters = ["osv", "npm"]
require = "any"
on_failure = "apply_fail_mode"

[adapters.socket]
enabled = true
timeout_ms = 2500
batch_size = 50
retries = 1
# secret_key = "socket_token"

[adapters.osv]
enabled = true
timeout_ms = 3000
batch_size = 100
retries = 0

[adapters.npm]
enabled = true
timeout_ms = 3000
batch_size = 100
retries = 0

[telemetry]
enabled = false
```

`fail_mode = "open"` (the default) returns known findings when coverage falls short; `"closed"` blocks with incomplete coverage. See [Dependency scanning](dependencies.md) and [policy](policy.md).

### Dependency ignores

Suppress specific dependency findings in `revet-scanner.toml`. Each entry requires a human `reason`; an empty reason is a configuration error. Omit `id` to suppress every finding for the package. Set `version` to an exact version or a semver range to scope the entry. Ignores apply before severity and failure decisions and before SARIF output. Suppressed findings are counted and listed with their reason in the JSON output (`suppressedFindings` and `suppressedCount`) and reported in the install diagnostic.

```toml
[[dependency_ignores]]
package = "lodash"
id = "GHSA-r5fr-rjxr-66jc"
reason = "Replaced by lodash-es; removal tracked in the cleanup ticket."

[[dependency_ignores]]
package = "example-internal"
version = ">=1.0.0 <2.0.0"
reason = "Internal stub with no network surface."
```

## Secrets

Explicit secret references use Bun's operating-system credential store. Keep credentials out of source control and logs. Use `secret_key` on `adapters.socket` or `secret://NAME` in telemetry headers. The Bun secret service is `bun-revet-scanner`. A configured Socket token is passed only to the Socket worker. Run `init` to store an optional token without echoing it or writing it to TOML. Without a token, Socket free mode remains available.

## Secret scanning

Configuration lives under `[secret_scanning]`, with its own policy and adapters; see [Secret scanning](secrets.md).

```toml
[secret_scanning]
policy = { mode = "fallback-tree", fatal_severities = ["malware", "critical", "high"], warn_severities = ["medium", "low"], tree = [{ id = "primary", adapters = ["betterleaks"], require = "all", on_failure = "apply_fail_mode" }] }

[secret_scanning.adapters.betterleaks]
enabled = true
timeout_ms = 10000
```

Exclude paths and suppress specific findings in the same file. Exclusions filter input files when the scanner passes a file list, and filter findings for every adapter. Suppressed findings appear with their reason in the JSON output and never reach SARIF or the failure decision.

```toml
[secret_scanning]
exclude_paths = ["**/tests/**", "**/*.test.ts"]

[[secret_scanning.ignores]]
rule_id = "generic-api-key"
path = "src/fixtures/**"
match_key = "page_token"
reason = "Test pagination data, not an access credential."
```

For Betterleaks, use `match_key` with a rule ID and path to limit an exception to one field.
Use a case-sensitive field name of up to 64 letters, digits, underscores, or hyphens.
Start the name with a letter or underscore.
The scanner checks JSON string fields, query parameters, and HTTP headers at the reported value.
It keeps the finding if the scanner cannot identify the field.
Omit `match_key` to match the entire rule and path instead.

## Code scanning

Configuration lives under `[code_scanning]`, with its own policy and adapters; see [Code scanning](code.md).

```toml
[code_scanning]
policy = { mode = "fallback-tree", fatal_severities = ["malware", "critical", "high"], warn_severities = ["medium", "low"], tree = [{ id = "primary", adapters = ["opengrep"], require = "all", on_failure = "apply_fail_mode" }] }

[code_scanning.adapters.opengrep]
enabled = true
timeout_ms = 10000
```

Code scanning accepts the same ignore settings. Each `ignores` entry requires a `reason` and a `rule_id`, a `path` glob, or both.

```toml
[code_scanning]
exclude_paths = ["**/generated/**"]

[[code_scanning.ignores]]
rule_id = "ts-console"
path = "src/legacy/**"
reason = "Legacy single-file demo."
```

Secrets adapters: `betterleaks` (default), `kingfisher`, `trufflehog`, `custom`. Code adapters: `opengrep` (default), `semgrep`, `bearer`, `codex-security`, `custom`. Every named alternative has a built-in runner. Use `--download-binaries` to install enabled built-in adapters, or provide their CLIs on `PATH`. Semgrep fetches default rules from its registry. Codex Security requires credentials, sends source to its configured model provider, and defaults to a ten-minute adapter timeout. A failed process or invalid report counts as incomplete coverage.

Each per-kind policy uses the same `fallback-tree`/`quorum`/`all-required`/`any` semantics as the dependency policy, with `fatal_severities` deciding which findings fail the scan. When a per-kind policy has no explicit tree and its default adapter is disabled, the tree is rebuilt from the enabled adapters (first as primary, the rest as a fallback `any` stage)—the same rule as the dependency default tree. Note that for secret/code scans an incomplete result always exits non-zero; the top-level `fail_mode` decides the dependency installer's behavior, not whether an incomplete `scan` reports coverage.

Custom adapters use array-of-tables syntax and must export `{ adapter: { scan(...) } }` (see [plugins](plugins.md)):

```toml
[[secret_scanning.adapters.custom]]
name = "my-scanner"
module = "./my-scanner.ts"
enabled = true
timeout_ms = 10000
```

```toml
[[code_scanning.adapters.custom]]
name = "my-code-scanner"
module = "./my-code-scanner.ts"
enabled = true
timeout_ms = 10000
```

A custom adapter's name may not reuse a built-in name for its kind. Reference custom adapters by `name` in the same policy tree.

## CLI scan

```sh
bun run bun-revet-scanner scan --kind secrets --changed main
bun run bun-revet-scanner scan --kind code --files "$(printf 'src/a.ts\nsrc/b.ts')"
bun run bun-revet-scanner scan --kind deps --format json
```

Flags: `--kind` (required), `--changed <base>` (merge-base semantics, excludes deleted files), `--files <list>`, `--format sarif|json|both`, `--output <path>`, `--download-binaries`, `--fail-on-findings`/`--no-fail-on-findings`, `--no-custom-adapters` (reject enabled custom adapters).

`--format json` emits a single valid JSON document containing the findings and scan metadata; `--output <path>` is honored for it and writes the document to that path instead of stdout. SARIF defaults to stdout in agents and CI (`AI_AGENT=1` / `CI=true`) and in other noninteractive runs, otherwise—only in an interactive terminal—to `.revet/sarif/<kind>-<timestamp>.sarif`. `--output` forces a path. When SARIF owns stdout it carries only SARIF JSON; the human summary (and, with `--format both`, the JSON document) goes to stderr so stdout stays parseable. An empty `--changed`/`--files`/`--staged` selection is a clean no-op: no adapter runs.

## Hooks

```sh
bun run bun-revet-scanner hook install --kind secrets --mode pre-commit
bun run bun-revet-scanner hook install --kind code --mode pre-push
```

The pre-commit hook scans staged files; the pre-push hook reads the push target from Git's pre-push stdin ref and scans files changed since the merge-base with that target, falling back to the branch's upstream (`@{upstream}`) when no push ref is available. Hooks are written to the directory Git resolves (`git rev-parse --git-path hooks`, honoring `core.hooksPath` and worktrees), are marked as managed by the scanner, and are never overwritten without consent.

## GitHub Action

The repository ships a reusable composite action at `action.yml`. It checks out the repo, installs Bun and the action bundle dependencies with lifecycle scripts disabled, and fetches full history when `base` is set. It downloads enabled built-in scanners by default (`download-binaries: "true"`), runs the scan with `$GITHUB_WORKSPACE` as the scan root, and writes the selected output to `revet-results.sarif`—SARIF with the default `sarif` format (and with `both`), or a JSON document with `format: json`. Inputs are `kind`, `base`, `format`, `fail-on-findings`, `download-binaries`, `upload-sarif`, `annotate`, and `allow-custom-adapters`. By default, the action uploads `revet-results.sarif` to GitHub code scanning under the per-kind category `bun-revet-scanner-<kind>` for the `sarif`/`both` formats (skipped for `json`); grant `security-events: write` or the upload warns and continues without failing the job. Fatal findings still fail the job after upload and annotations.

See [policy](policy.md), [telemetry](telemetry.md), and [plugins](plugins.md) for the relevant settings.
