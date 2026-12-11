# Troubleshooting guidance

- **Known advisory:** inspect the dependency version and advisory. Prefer an upgraded or removed dependency over weakening the policy.
- **Incomplete coverage:** confirm the installation uses public npm coordinates. Private or non-registry packages remain uncovered. Check adapter enablement, timeouts, fallback requirements, and provider availability.
- **TLS or certificates:** the scanner requires TLS 1.3 and verified server identity. Fix the endpoint or trust configuration instead of disabling verification.
- **Telemetry:** exporter failures do not affect install decisions. Check the configured HTTPS collector separately.
- **Finding unexpectedly absent:** check `exclude_paths`, per-kind `ignores`, and `[[dependency_ignores]]` in `revet-scanner.toml`; suppressed items appear with their reason in the JSON output and never reach SARIF. External `.betterleaks.toml` / `BETTERLEAKS_CONFIG` rules are ignored — migrate them into `revet-scanner.toml`.
- **Large lockfile times out during verification:** raise `verification_timeout_ms` (default 60s, maximum ten minutes); verification workers default to the number of logical CPUs. Provider slowness is bounded separately by `global_timeout_ms` and per-adapter `timeout_ms`; provider workers (`max_workers`) also default to the number of logical CPUs. The pools run sequentially.
- **`init` refuses to prompt:** interactive `init` needs both stdin and stdout to be TTYs and otherwise exits without writing files. Use a terminal, `init --dry-run`, or edit `revet-scanner.toml` directly.

See the [troubleshooting guide](https://mwillbanks.github.io/bun-revet-scanner/troubleshooting/).
