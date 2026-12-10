# Configuration and policy

Runtime environment overrides take precedence over `revet-scanner.toml`. TOML overrides the `revetScanner` object in `package.json`. Named fields merge; arrays replace.

The default fallback tree starts with Socket. OSV and npm run in parallel after incomplete Socket coverage. Either secondary can satisfy coverage. Quorum counts completed providers, not findings. An explicit tree must use enabled adapters.

Keep telemetry off unless the project opts in and provides an HTTPS OTLP collector. Store a Socket token through `init` or the system credential store. A TOML `secret_key` only names that entry.

See the [configuration guide](https://mwillbanks.github.io/bun-revet-scanner/configuration/) for all settings.

## Scanning

`[secret_scanning]` and `[code_scanning]` configure per-kind adapters and policies, using the same `fallback-tree`/`quorum`/`all-required`/`any` semantics as the dependency policy. Custom adapters use `[[adapters.custom]]` array-of-tables syntax and must export `{ adapter: { scan(...) } }`.

`scan` writes SARIF to stdout in agents and CI (`AI_AGENT=1` / `CI=true`), otherwise to `.revet/sarif/<kind>-<timestamp>.sarif`. `--output <path>` forces a path.
