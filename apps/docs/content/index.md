# Bun Revet Scanner

Scan public npm dependencies before Bun installs them. Bun Revet Scanner combines the official Socket scanner with OSV and npm advisory feeds.

[Install the scanner](setup.md), then choose a [policy](policy.md).

## What it protects

Known vulnerability and supply-chain findings can stop an installation. The scanner preserves provider findings when other providers fail. A completed scan is not a guarantee that a dependency is safe.

## Native Bun

The scanner and this static documentation build use Bun 1.4.5. Bun supplies workspaces, tests, TypeScript checks, workers, SQLite, TOML, and bundling. The documentation works without JavaScript; JavaScript adds local search.

## Start here

- [Configuration](configuration.md): settings, precedence, and secrets.
- [Providers](providers.md): coverage and upstream behavior.
- [Privacy](privacy.md): what leaves your machine.
- [Troubleshooting](troubleshooting.md): installation and service failures.
