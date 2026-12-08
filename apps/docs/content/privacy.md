# Privacy

Public vulnerability services receive public npm package names and exact versions. Private dependency names, requested ranges, and tarball addresses are not submitted by built-in providers.

## Local data

OSV and npm findings can persist in a local SQLite cache. Cache entries do not contain credentials. Socket organization decisions and custom plugin results are not cached.

## Credentials

Use Bun's secret store for configured secrets. Socket receives its token only within its worker. Do not place credentials in TOML, package files, issue reports, or logs.

## Telemetry

Telemetry is disabled by default. Enabling it requires an explicit HTTPS collector. Records contain aggregate counts and provider outcomes, not package names, raw errors, credentials, or local paths.

See [telemetry](telemetry.md) for delivery limits.

## Plugins

A custom plugin executes trusted project code and can access the same resources as that code. Worker isolation does not prevent plugin data access. Review a plugin before enabling it.
