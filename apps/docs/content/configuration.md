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

See [policy](policy.md), [telemetry](telemetry.md), and [plugins](plugins.md) for the relevant settings.
