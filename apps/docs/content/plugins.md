---
title: "Plugins"
description: "Build trusted dependency providers and code or secret scanning adapters with the Bun Revet Scanner plugin APIs."
---

# Plugins

All three scanners share one plugin style. You enable a plugin explicitly in `revet-scanner.toml`, naming a module and optional options; the scanner loads that module, gives it a deadline, and evaluates its result through the configured policy. A plugin only runs when it is enabled and referenced by the policy.

## Shared contract

Each custom entry needs a unique `name` (it must not collide with a built-in adapter name), a `module`, `enabled = true`, and optionally `timeout_ms`, `batch_size`, `retries`, and an `options` table. The module must be a local path or an npm import, not a URL. Relative module paths resolve against the project root.

Your module exports an object with a `scan` function—as a named `adapter` export (required for dependency providers, also accepted for secret/code adapters) or, for secret/code adapters, as the default export:

```ts
export const adapter = {
  async scan(input, context, signal) {
    signal.throwIfAborted();
    // Do the work, honor cancellation, and report coverage honestly.
    return { findings: [], complete: false };
  },
};
```

Return `complete: true` only when every assigned input was actually checked. A finding you cannot check for is not a clean result.

## Dependency providers

Declare custom dependency providers under `[[adapters.custom]]` and reference the `name` in the dependency policy:

```toml
[[adapters.custom]]
name = "internal-feed"
module = "./scripts/internal-feed.ts"
enabled = true
timeout_ms = 2000
batch_size = 100
retries = 0

[adapters.custom.options]
endpoint = "https://security.example.test"
```

The dependency adapter contract is exported from `@mwillbanks/bun-revet-scanner/adapter`:

```ts
import type { Adapter } from "@mwillbanks/bun-revet-scanner/adapter";

export const adapter: Adapter = {
  async scan(packages, context, signal) {
    signal.throwIfAborted();
    // packages: { name, version }[]—use context.fetch for HTTPS
    // requests and context.options for the configured options table.
    return { findings: [], complete: packages.length === 0 };
  },
};
```

A finding identifies its exact package and version, advisory ID, and description, with optional severity, aliases, URL, or provider disposition (`level`). Supply aliases only from trustworthy source data.

Custom dependency providers run in a worker. The coordinator supplies a deadline signal and secure transport, and can terminate the worker at the deadline; `context.fetch` is the TLS-validating transport, not the global `fetch`.

## Secret-scanning adapters

Declare custom secret adapters under `[[secret_scanning.adapters.custom]]` and reference the `name` in the `[secret_scanning]` policy:

```toml
[[secret_scanning.adapters.custom]]
name = "my-secret-scanner"
module = "./scripts/my-secret-scanner.ts"
enabled = true
timeout_ms = 10000

[secret_scanning.adapters.custom.options]
# scanner-specific settings
```

Secret adapters run in-process (not in a worker) and implement the code-scan adapter shape: `scan(input, context, signal)` where `input` is `{ repoRoot, files?, signal, spawn? }`, `context` is `{ options, spawn? }`, and the result is `{ findings, sarif, complete }`. Each finding needs `tool`, `ruleId`, `file`, and `description`, with optional `severity`, `line`, `column`, `endLine`, `endColumn`, and `url`. The scanner rebuilds the emitted SARIF from the findings, so populate `findings` rather than relying on the `sarif` field.

The built-in secret scanners are `betterleaks` (default), `kingfisher`, and `trufflehog` (see [Secret scanning](secrets.md)). A custom adapter's name may not reuse those built-in names.

## Code-scanning adapters

Declare custom code adapters under `[[code_scanning.adapters.custom]]` and reference the `name` in the `[code_scanning]` policy:

```toml
[[code_scanning.adapters.custom]]
name = "my-code-scanner"
module = "./scripts/my-code-scanner.ts"
enabled = true
timeout_ms = 10000
```

Code adapters use the same in-process `scan(input, context, signal)` contract as secret adapters, with the same finding shape. The `spawn` helper in the input/context runs a command with the scan signal attached; adapters that shell out to a tool (as the built-in betterleaks and opengrep adapters do) should use it so cancellation and timeouts reach the child process.

The built-in code scanners are `opengrep` (default), `semgrep`, `bearer`, and `codex-security` (see [Code scanning](code.md)).

## Choosing timeouts

- Dependency providers: `timeout_ms` may be at most 5000 ms, and each provider also runs inside the shared scan budget (`global_timeout_ms`, five seconds by default), so the effective deadline is whichever expires first. A custom provider defaults to 2000 ms. Keep individual timeouts inside the global budget so fallback stages still have time to run.
- Secret/code adapters: `timeout_ms` ranges up to 600000 ms, defaulting to 30000 ms for OpenGrep, 600000 ms for Codex Security, 10000 ms for other built-ins, and 2000 ms for custom entries. The timeout is hard: the scan races the adapter against expiry, aborts its signal, and treats it as failed even if the adapter ignores cancellation.

## Failure and coverage semantics

Dependency providers: report `complete: true` only when every assigned package was checked. Throwing, returning `complete: false`, or expiring makes that provider incomplete for policy purposes; known findings from other providers are retained, and `fail_mode` decides whether incomplete coverage blocks.

Secret/code adapters: a module that fails to load, throws, or times out becomes a failed runner for policy purposes, not a rejection of the whole scan, and its findings are discarded. The policy (`fallback-tree`, `quorum`, `all-required`, or `any`) then decides whether coverage is satisfied. When the CLI resolves an empty target list (`--changed`, `--files`, or `--staged`), no adapter runs and the scan completes clean.

## Trust

Plugins are trusted code. Dependency-provider workers are an execution boundary, not a sandbox: they do not restrict filesystem, network, or secret access. Secret/code adapters run in-process with full access to the host process. Run only modules you trust, and use the provided transport instead of creating an alternative TLS policy. Plugin results are not persisted in Bun Revet Scanner's cache.
