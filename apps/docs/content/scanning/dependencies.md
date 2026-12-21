---
title: "Dependency scanning"
description: "Scan npm dependencies during Bun installs or from a lockfile. Choose providers and policy thresholds for blocking vulnerable packages."
---

# Dependency scanning

Bun Revet Scanner screens npm dependencies at install time, before Bun installs them. Configure the hook in `bunfig.toml`:

```toml
[install.security]
scanner = "@mwillbanks/bun-revet-scanner"
```

See [Installation](../setup.md) for `init`, which writes this hook and your dependency provider and policy choices to `revet-scanner.toml`.

## What is checked

Built-in providers receive verified public npm names and exact versions only. They do not receive tarball URLs or requested version ranges. Private and non-registry inputs remain uncovered rather than being declared clean; a dependency with no eligible public coordinates cannot be cleared by these providers.

The default coverage is:

- Socket first, using the official `@socketsecurity/bun-security-scanner` package. Free mode works without a token; authenticated mode applies Socket's policy.
- If Socket cannot provide full coverage, OSV and npm run together, and either can satisfy the fallback stage. OSV batch queries return advisory IDs with detail enrichment; npm submits public package versions to its Bulk Advisory endpoint.

See [Dependency providers](../providers.md) for the deeper provider reference, and [Plugins](../plugins.md) for custom dependency providers.

## Policy and failure

The default policy is a `fallback-tree` with malware and critical severities fatal and high, medium, and unknown severities warning. `fail_mode = "open"` (the default) returns known findings when coverage falls short; `fail_mode = "closed"` blocks the install with incomplete coverage. Neither mode suppresses a known finding. See [Policy and CI](../policy.md).

Provider requests, retries, and fallback stages share the configured global deadline (five seconds by default, up to ten minutes). Verification of public coordinates runs on a separate budget (`verification_timeout_ms` and `verification_workers`, which defaults to the number of logical CPUs) before the providers start, so a large lockfile cannot spend the provider deadline on registry checks. `max_workers` also defaults to the number of logical CPUs; the verification and provider pools run sequentially, never at the same time. Successful OSV and npm results are cached for six hours by default. See [Cache](../cache.md).

Suppress an accepted finding with a `[[dependency_ignores]]` entry (package, optional advisory `id` or `version`, mandatory `reason`). Suppressed findings are excluded before the failure decision and from SARIF, and are reported in the JSON output and install diagnostic. See [Configuration](../configuration.md#dependency-ignores).

## Scanning a lockfile directly

The same providers can scan a project's existing lockfile without an install:

```sh
bun run bun-revet-scanner scan --kind deps
bun run bun-revet-scanner scan --kind deps --format json
```

This reads `bun.lock` in the project root. `--changed`, `--files`, and `--staged` do not apply to the `deps` kind. Output routing matches the other scan kinds: SARIF with the default `sarif` format, a JSON document with `format: json`, or both; `--output <path>` forces a file path. See [Secret scanning](secrets.md) for the shared output and routing rules.

## GitHub Action

The composite action accepts `kind: deps` (see [Secret scanning](secrets.md#github-action) for the shared inputs).

## Bun audit adapter

Select `bun-audit` with `init --yes --adapters bun-audit --policy any` to use Bun's native advisory check for install and lockfile scans.
Revet applies its normal policy to the results. See [Dependency providers](../providers.md) for details.
