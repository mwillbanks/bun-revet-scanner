---
title: "Dependency providers"
description: "Compare Socket, OSV, and npm audit for Bun dependency scans. Configure provider order, fallback, quorum, and timeouts."
---

# Dependency providers

This is the deeper provider reference behind [Dependency scanning](dependencies.md). Built-in providers receive verified public npm names and exact versions only. They do not receive tarball URLs or requested version ranges. Private and non-registry inputs remain uncovered rather than being declared clean.

## Socket

Bun Revet Scanner uses the official `@socketsecurity/bun-security-scanner` package. Free mode works without a token. Authenticated mode applies Socket's policy. Bun Revet Scanner preserves official advisories and does not maintain a replacement Socket API client.

Socket can report supply chain risks, including typosquatting. Bun Revet Scanner does not claim a separate offline typo-detection database.

## OSV

OSV batch queries return advisory IDs. Bun Revet Scanner follows pagination and retrieves advisory details for aliases and severity. If detail enrichment fails, known IDs remain findings with unknown severity.

## npm

Bun Revet Scanner submits public package versions to npm's Bulk Advisory endpoint. It tests returned affected ranges against the exact submitted versions with Bun's semver implementation.

## Bun audit

Enable this optional provider with `[adapters.bun-audit]` and `enabled = true`. For example, select OSV and Bun audit with `init --yes --adapters osv,bun-audit --policy any`.

The worker runs `bun audit --json` against a temporary lockfile containing only the verified package versions in its batch. It does not install dependencies, change your lockfile, or apply fixes.
The standalone CLI requires Bun 1.5 on PATH for this provider. Missing Bun or invalid output counts as unavailable coverage.
Bun audit and npm use the same advisory source. Together they count as one source for quorum.

## Network requirements

All scanner API requests require TLS 1.3, certificate validation, and hostname validation. Redirects and plaintext API requests are rejected. Socket transport guards apply only in its worker.

## Concurrency

Up to four workers share the scan budget. Workers run batches, report results, and terminate after completion or failure. A worker is an execution boundary, not a security sandbox.
