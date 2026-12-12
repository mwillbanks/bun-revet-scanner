---
title: "Privacy"
description: "Understand provider requests, local code and secret processing, and opt-in telemetry before enabling Bun Revet Scanner."
---

# Privacy

Each scanner has a different data boundary. This page covers all three—dependency, secret, and code scanning—plus the caches, credentials, and telemetry they involve.

## Dependency scanning

Public vulnerability services receive only eligible public npm coordinates: package names and exact versions that can be represented publicly. Private dependency names, requested ranges, and tarball addresses are not submitted by built-in providers. Inputs that cannot be represented publicly are reported as incomplete coverage rather than submitted.

## Secret and code scanning

Secret and code scans run locally. The scanned files stay on your machine. Findings stay local too, unless you publish the output—as the GitHub Action does by default (`upload-sarif: "true"` uploads SARIF to code scanning; set the input to `"false"` to keep results local). The one network exception is `--download-binaries` (and the GitHub Action, which requests it by default): that fetches the pinned `betterleaks`/`opengrep` release for your platform from its upstream release URL after verifying the pinned SHA-256 checksum. No repository content is sent in that request. Without `--download-binaries`, a `betterleaks` or `opengrep` binary already on `PATH` (or an already-downloaded verified cache entry) is used instead.

## Local data

OSV and npm findings can persist in a local SQLite cache. Cache entries do not contain credentials. Socket organization decisions and custom plugin results are not cached. Secret and code scan results are not cached either—each run executes its tools again (only the downloaded binaries themselves are kept, checksum-verified, under the binary cache; see [cache](cache.md)).

## Credentials

Use Bun's secret store for configured secrets. Socket receives its token only within its worker. Do not place credentials in TOML, package files, issue reports, or logs.

## Telemetry

Telemetry is disabled by default. Enabling it requires an explicit HTTPS collector. Records contain aggregate counts and provider outcomes, not package names, raw errors, credentials, or local paths. Telemetry is emitted by the dependency scanner (the installer hook and `scan --kind deps`); secret and code scans emit none. See [telemetry](telemetry.md) for delivery limits.

## Plugins

A custom plugin executes trusted project code and can access the same resources as that code. Worker isolation does not prevent plugin data access. Review a plugin before enabling it.
