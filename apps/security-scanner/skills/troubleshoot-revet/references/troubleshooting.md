# Troubleshooting guidance

- **Known advisory:** inspect the dependency version and advisory. Prefer an upgraded or removed dependency over weakening the policy.
- **Incomplete coverage:** confirm the installation uses public npm coordinates. Private or non-registry packages remain uncovered. Check adapter enablement, timeouts, fallback requirements, and provider availability.
- **TLS or certificates:** the scanner requires TLS 1.3 and verified server identity. Fix the endpoint or trust configuration instead of disabling verification.
- **Telemetry:** exporter failures do not affect install decisions. Check the configured HTTPS collector separately.

See the [troubleshooting guide](https://mwillbanks.github.io/bun-revet-scanner/troubleshooting/).
