# Telemetry

Telemetry is disabled by default. Opt in during `init` or configure it explicitly. Enable it only with an explicit HTTPS OTLP HTTP/JSON collector.

## Data

Traces and logs report scan duration, provider completion counts, and cache hits. They exclude package names, credentials, paths, and raw errors.

## Delivery

Requests require TLS 1.3 and valid server identity. Delivery uses the remaining scan budget and never waits more than 500 milliseconds to flush. Collector failures do not change security findings or the installation decision.

## Authentication

Use a supported secret reference for collector authorization. Do not put plaintext credentials in committed configuration.

See [privacy](privacy.md) for the data boundary and [troubleshooting](troubleshooting.md) for collector failures.
