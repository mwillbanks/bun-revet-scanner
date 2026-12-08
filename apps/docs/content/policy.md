# Policy and CI

A finding is not a provider failure. Bun Revet Scanner retains known findings when another batch or provider becomes unavailable.

## Modes

- `fallback-tree`: run the first stage; follow its failure successor when coverage is incomplete.
- `quorum`: require the configured number of completed providers.
- `all-required`: require every selected provider to complete.
- `any`: require one selected provider to complete.

A provider completes only when it covers all eligible inputs assigned to it. An `any` stage needs one complete provider; an `all` stage needs every listed provider. In quorum, all-required, and any-provider modes, all enabled providers are eligible to run without a primary stage.

Configuration rejects cycles, unreachable stages, missing references, and impossible quorums. If you disable a built-in adapter, the default tree adapts to the enabled adapters. If you define a custom tree, remove disabled adapters from its stages. For example, use `mode = "quorum"` with `quorum_min = 2` to require two of three enabled feeds.

## Findings

Malware and critical severity are fatal by default. High, medium, and unknown severities warn. Low findings are omitted by default. Socket's official fatal and warning decisions are never downgraded.

Explicit provider aliases join duplicate advisories. Bun Revet Scanner does not guess that unrelated IDs describe the same issue.

## Outages

Fail-open prints a sanitized diagnostic and returns known findings when coverage falls short. Fail-closed blocks an installation with incomplete coverage. Neither mode suppresses a known finding.

The scan budget includes worker startup, fallback, and cleanup. The primary stage cannot consume time reserved for fallback.

## CI behavior

Bun stops noninteractive installs for both fatal and warning advisories. A warning does not mean a CI install succeeds. A full `bun install` is required to qualify the full installation set.

See [providers](providers.md) for inputs that cannot be checked.
