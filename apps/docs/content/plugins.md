# Plugins

Import the public adapter contract from `@mwillbanks/bun-revet-scanner/adapter`. A plugin implements batched scanning and returns normalized findings with an explicit completion flag.

## Contract

```ts
import type { Adapter } from "@mwillbanks/bun-revet-scanner/adapter";

export const adapter: Adapter = {
  async scan(packages, context, signal) {
    signal.throwIfAborted();
    // Use context.fetch for HTTPS requests and honor cancellation.
    return { findings: [], complete: packages.length === 0 };
  },
};
```

This example deliberately does not claim coverage for nonempty input. Return `complete: true` only when every assigned input was checked.

A finding identifies its exact package and version, advisory ID, description, and optional severity, aliases, URL, or provider disposition. Supply aliases only from trustworthy source data.

## Execution

Enable a plugin explicitly through its configured module and options:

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

Select this adapter name in the policy. A fallback tree must reference enabled providers; an `any`, `quorum`, or `all-required` policy evaluates the enabled set. Bun Revet Scanner loads the module in a worker and supplies a deadline signal and secure transport. The coordinator can terminate the worker at the deadline.

## Trust

Plugins are trusted code. Workers do not sandbox filesystem, network, or secret access. Plugin results are not persisted in Bun Revet Scanner's cache.

Use the provided transport instead of creating an alternative TLS policy.
