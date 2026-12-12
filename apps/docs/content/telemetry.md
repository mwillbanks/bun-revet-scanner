---
title: "Telemetry"
description: "Enable opt-in OpenTelemetry export and inspect which scanner diagnostic attributes are sent."
---

# Telemetry

Telemetry is disabled by default. Opt in during `init` (`Enable OTLP telemetry?`) or configure it explicitly under `[telemetry]` in `revet-scanner.toml`. Enable it only with an explicit HTTPS OTLP HTTP/JSON collector—an `http:` endpoint, or one carrying credentials, a query, or a fragment, is rejected at startup. Names are current as of this version: `telemetry.enabled`, `telemetry.endpoint`, `telemetry.traces`, `telemetry.logs`, `telemetry.errors`, and `telemetry.headers`.

## Scope

Telemetry is emitted by the dependency scanner only: the installer hook and `scan --kind deps`, which share the scan coordinator. Secret and code scans (`scan --kind secrets` / `--kind code`, including via git hooks and the GitHub Action) emit no telemetry—there is no per-adapter export on those paths. Enabling telemetry therefore does not send anything about secret or code scan runs.

## Data

Traces and logs report scan duration, provider completion counts, and cache hits. They exclude package names, credentials, paths, and raw errors. Further narrowing: `traces` and `logs` gate the respective payloads, and `errors` additionally enables a log record when provider completion is incomplete.

## Delivery

Requests require TLS 1.3 and valid server identity. Delivery uses the remaining scan budget and never waits more than 500 milliseconds to flush. Collector failures do not change security findings or the installation decision.

## Authentication

Use a supported secret reference (`secret://NAME`) for collector authorization headers under `telemetry.headers`. Do not put plaintext credentials in committed configuration.

See [privacy](privacy.md) for the data boundary and [troubleshooting](troubleshooting.md) for collector failures.
