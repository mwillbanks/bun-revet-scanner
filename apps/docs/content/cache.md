# Cache

Bun Revet Scanner uses Bun's SQLite implementation for completed OSV and npm results. The default lifetime is six hours.

## Identity

Cache identity includes provider, normalization version, package, and exact version. Clean and finding-bearing completed responses can be cached. Bun Revet Scanner applies the current policy after reading cached findings.

## Exclusions

Incomplete results, Socket organization decisions, and plugin results are not cached. Bun Revet Scanner does not reuse an outage as a clean result.

## Failure behavior

Cache access stays in the coordinator. If storage is unavailable, the scan continues without the cache. Concurrent installs must not leave partial cache records.

Use `cache_ttl_seconds` or `REVET_SCANNER_CACHE_TTL_SECONDS` to select the supported cache lifetime. Check [configuration](configuration.md) before changing settings.
