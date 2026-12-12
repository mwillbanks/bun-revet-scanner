---
title: "Cache"
description: "Control SQLite advisory caching, freshness, and expired-result behavior for Bun dependency scans."
---

# Cache

Bun Revet Scanner caches two different things, and does not cache a third. This page describes each.

## Dependency results cache

The scanner uses Bun's SQLite implementation (`findings-v1.sqlite`, under `$XDG_CACHE_HOME/bun-revet-scanner` or `~/.cache/bun-revet-scanner`) for completed OSV and npm results. The default lifetime is six hours (`cache_ttl_seconds`, default `21600`).

Cache identity includes provider, normalization version, package, and exact version. Clean and finding-bearing completed responses can be cached. The scanner applies the current policy after reading cached findings, so a policy change takes effect even on a cache hit.

## Downloaded binary cache

When `--download-binaries` fetches `betterleaks` or `opengrep`, the binary is stored under the same cache directory (`bin/<tool>/<version>/` inside `bun-revet-scanner`). Cache hits are never executed unverified: a raw binary must hash to the pinned SHA-256, and an extracted archive binary must match the sidecar recorded when its archive verified. A tampered, truncated, or otherwise unverifiable entry is discarded and re-downloaded once; if verification still fails, the binary is not used. On platforms with no pinned spec, no download is attempted and a binary on `PATH` is used instead.

## What is not cached

Secret and code scan results are not cached: every `scan --kind secrets` / `scan --kind code` run executes its adapters against the target again. Incomplete results, Socket organization decisions, and plugin results are not cached either. The scanner does not reuse an outage as a clean result.

## Failure behavior

Cache access stays in the coordinator. If storage is unavailable, the scan continues without the cache. Concurrent installs must not leave partial cache records.

Use `cache_ttl_seconds` or `REVET_SCANNER_CACHE_TTL_SECONDS` to select the supported cache lifetime (a zero TTL disables storing dependency results). Check [configuration](configuration.md) before changing settings.
