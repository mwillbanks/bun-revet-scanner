# Configuration and policy

Runtime environment overrides take precedence over `revet-scanner.toml`. TOML overrides the `revetScanner` object in `package.json`. Named fields merge; arrays replace.

The default fallback tree starts with Socket. OSV and npm run in parallel after incomplete Socket coverage. Either secondary can satisfy coverage. Quorum counts completed providers, not findings. An explicit tree must use enabled adapters.

Keep telemetry off unless the project opts in and provides an HTTPS OTLP collector. Store a Socket token through `init` or the system credential store. A TOML `secret_key` only names that entry.

See the [configuration guide](https://mwillbanks.github.io/bun-revet-scanner/configuration/) for all settings.

## Scanning

`[secret_scanning]` and `[code_scanning]` configure per-kind adapters and policies, using the same `fallback-tree`/`quorum`/`all-required`/`any` semantics as the dependency policy. Custom adapters use `[[secret_scanning.adapters.custom]]` for secrets or `[[code_scanning.adapters.custom]]` for code, and must export `{ adapter: { scan(...) } }`. `--format json` emits a single valid JSON document of findings and scan metadata, and honors `--output <path>`.

`scan` writes SARIF to stdout in agents and CI (`AI_AGENT=1` / `CI=true`) and in other noninteractive or piped runs; only in an interactive terminal does it default to `.revet/sarif/<kind>-<timestamp>.sarif`. `--output <path>` forces a path.

For GitHub Actions, use the bundled scanner for untrusted pull requests. For a trusted lockfile and installed package, see [installed-scanner setup](https://mwillbanks.github.io/bun-revet-scanner/setup/#use-the-installed-scanner). Keep custom adapters disabled unless you trust their code and intend to run them.

## Ignores, budgets, and migration

All ignores live in `revet-scanner.toml` and require a human `reason`. `[[dependency_ignores]]` takes `package` plus optional advisory `id` and `version` (exact version or semver range). Per-kind `exclude_paths` globs filter input files and findings; `[[secret_scanning.ignores]]` / `[[code_scanning.ignores]]` take `rule_id` and/or `path`. For Betterleaks, add a literal, case-sensitive `match_key` with both `rule_id` and `path` to limit an exception to one field. Slash-less globs match basenames at any depth. Suppressed findings stay out of SARIF and failure decisions and appear with their reason in the JSON output (`suppressedFindings`, `suppressedCount`, `excludedFiles`).

Move rules from an external betterleaks config (`.betterleaks.toml` / `BETTERLEAKS_CONFIG`) into `exclude_paths` and `ignores` under `[secret_scanning]`; the scanner does not read the external file, so stale external rules have no effect after migration.

Package verification runs before providers on its own budget: `verification_timeout_ms` (default 60s, maximum ten minutes) and `verification_workers` (defaults to the number of logical CPUs, maximum 128). Providers then run under `global_timeout_ms` (default 5s, maximum ten minutes) with `max_workers` (defaults to the number of logical CPUs, maximum 64). The pools run sequentially, so equal defaults do not oversubscribe the host. Environment overrides: `REVET_SCANNER_VERIFICATION_TIMEOUT_MS`, `REVET_SCANNER_VERIFICATION_WORKERS`, `REVET_SCANNER_MAX_WORKERS`.

Interactive `init` prompts only when both stdin and stdout are TTYs; otherwise it exits without prompting or writing files. Use `init --dry-run` to preview or edit `revet-scanner.toml` directly.
