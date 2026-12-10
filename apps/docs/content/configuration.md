# Configuration

Configure Bun Revet Scanner in `revet-scanner.toml` or the `revetScanner` object in `package.json`. Do not store tokens in either file.

## Precedence

Runtime environment overrides take precedence over TOML settings. TOML settings override the package object. Built-in defaults fill missing settings. Named settings merge; arrays replace.

The initializer accepts command flags for initialization only. They do not become hidden overrides for later installs.

## Defaults

The default fallback tree runs Socket first. If Socket cannot provide full coverage, OSV and npm run together. Either can satisfy fallback coverage. All requests, retries, and fallback stages share the five-second deadline. Successful OSV and npm results have a six-hour cache lifetime. Telemetry is disabled.

Setup writes your selected adapter flags and policy as active TOML settings. To define an explicit fallback tree, list all stages you want to use because the array replaces the default tree.

```toml
fail_mode = "open"
global_timeout_ms = 5000
cache_ttl_seconds = 21600
max_workers = 4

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

Supported runtime overrides include `REVET_SCANNER_FAIL_MODE`, `REVET_SCANNER_GLOBAL_TIMEOUT_MS`, `REVET_SCANNER_CACHE_TTL_SECONDS`, and `REVET_SCANNER_MAX_WORKERS`. Invalid configuration stops startup; it is not a provider outage.

## Secrets

Explicit secret references use Bun's operating-system credential store. Keep credentials out of source control and logs. Use `secret_key` on `adapters.socket` or `secret://NAME` in telemetry headers. The Bun secret service is `bun-revet-scanner`. A configured Socket token is passed only to the Socket worker. Run `init` to store an optional token without echoing it or writing it to TOML. Without a token, Socket free mode remains available.

## Secret and code scanning

The scanner also ships `scan` subcommands for secret and code security scanning, emitting SARIF 2.1.0. Configuration lives under `[secret_scanning]` and `[code_scanning]`.

```toml
[secret_scanning]
policy = { mode = "fallback-tree", tree = [{ id = "primary", adapters = ["betterleaks"], require = "all", on_failure = "apply_fail_mode" }] }
fatal_severities = ["malware", "critical", "high"]
warn_severities = ["medium", "low"]

[secret_scanning.adapters.betterleaks]
enabled = true
timeout_ms = 10000

[code_scanning]
policy = { mode = "fallback-tree", tree = [{ id = "primary", adapters = ["opengrep"], require = "all", on_failure = "apply_fail_mode" }] }

[code_scanning.adapters.opengrep]
enabled = true
timeout_ms = 10000
```

Secrets adapters: `betterleaks` (default), `kingfisher`, `trufflehog`, `custom`. Code adapters: `opengrep` (default), `semgrep`, `bearer`, `codex-security`, `custom`. Custom adapters use array-of-tables syntax and must export `{ adapter: { scan(...) } }`:

```toml
[[secret_scanning.adapters.custom]]
name = "my-scanner"
module = "./my-scanner.ts"
enabled = true
```

The policy tree uses the same `fallback-tree`/`quorum`/`all-required`/`any` semantics as the dependency policy, with `fatal_severities` deciding which findings fail the scan.

## CLI scan

```sh
bun run bun-revet-scanner scan --kind secrets --changed main
bun run bun-revet-scanner scan --kind code --files "src/a.ts\nsrc/b.ts"
bun run bun-revet-scanner scan --kind deps --format json
```

Flags: `--kind` (required), `--changed <base>` (merge-base semantics, excludes deleted files), `--files <list>`, `--format sarif|json|both`, `--output <path>`, `--download-binaries`, `--fail-on-findings`/`--no-fail-on-findings`.

SARIF defaults to stdout when `AI_AGENT=1` or `CI=true`, otherwise to `.revet/sarif/<kind>-<timestamp>.sarif`. `--output` forces a path.

## Hooks

```sh
bun run bun-revet-scanner hook install --kind secrets --mode pre-commit
bun run bun-revet-scanner hook install --kind code --mode pre-push
```

The pre-commit hook scans staged files; the pre-push hook scans files changed since the merge-base with the push target. Hooks are marked as managed by the scanner and are never overwritten without consent.

## GitHub Action

The repository ships a reusable composite action at `action.yml`. It checks out the repo, installs Bun, runs the scan, and writes SARIF to `revet-results.sarif`. Uploading the SARIF file is left to your workflow.

See [policy](policy.md), [telemetry](telemetry.md), and [plugins](plugins.md) for the relevant settings.
