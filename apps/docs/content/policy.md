---
title: "Policy and CI"
description: "Set failure thresholds and provider coverage for dependency, secret, and code findings in Bun installs and CI."
---

# Policy and CI

A finding is not a provider failure. Bun Revet Scanner retains known findings when another batch or provider becomes unavailable.

## Modes

The same four modes govern all three scanners—dependencies ([providers](providers.md)), secrets ([secrets](secrets.md)), and code ([code](code.md))—each with its own policy block (`[policy]`, `[secret_scanning]`, `[code_scanning]`):

- `fallback-tree`: run the first stage; follow its failure successor when coverage is incomplete.
- `quorum`: require the configured number of completed providers.
- `all-required`: require every selected provider to complete.
- `any`: require one selected provider to complete.

A provider completes only when it covers all eligible inputs assigned to it. An `any` stage needs one complete provider; an `all` stage needs every listed provider. In quorum, all-required, and any-provider modes, all enabled providers are eligible to run without a primary stage.

Configuration rejects cycles, unreachable stages, missing references, and impossible quorums. If you disable a built-in adapter, the default tree adapts to the enabled adapters. If you define a custom tree, remove disabled adapters from its stages. For example, use `mode = "quorum"` with `quorum_min = 2` to require two of three enabled feeds.

Enabling a config-recognized alternative adapter (`kingfisher`, `trufflehog`, `semgrep`, `bearer`, `codex-security`) counts as a runner that failed to load, not as a completed provider and not as a whole-scan rejection: the policy then decides whether coverage is satisfied, and with the default single-adapter tree the scan is incomplete. Only `betterleaks` (secrets) and `opengrep` (code) ship built-in implementations today; use a [custom adapter](plugins.md) for other tools.

## Findings

For dependencies, malware and critical severity are fatal by default. High, medium, and unknown severities warn. Low findings are omitted by default. Socket's official fatal and warning decisions are never downgraded.

For secret and code scanning, the default fatal severities are `malware`, `critical`, and `high` (warn: `medium`, `low`). `--fail-on-findings` is the default exit behavior: fatal findings exit non-zero, and `--no-fail-on-findings` makes the same scan report the findings without failing on them. An incomplete scan always exits non-zero regardless—`--no-fail-on-findings` does not excuse missing coverage.

Explicit provider aliases join duplicate advisories. Bun Revet Scanner does not guess that unrelated IDs describe the same issue.

## Outages

Fail-open (`fail_mode = "open"`) prints a sanitized diagnostic and returns known findings when dependency coverage falls short. Fail-closed (`"closed"`) blocks an installation with incomplete coverage. Neither mode suppresses a known finding.

The scan budget includes worker startup, fallback, and cleanup. The primary stage cannot consume time reserved for fallback.

## CI behavior

Bun stops noninteractive installs for both fatal and warning advisories. A warning does not mean a CI install succeeds. A full `bun install` is required to qualify the full installation set.

For `scan` in CI and agents (`AI_AGENT=1` / `CI=true`), SARIF goes to stdout and carries only SARIF JSON—the human summary, and the JSON document with `--format both`, go to stderr, so stdout stays machine-parseable. `--format json` emits a single valid JSON document; `--output <path>` writes the selected document to a file instead of stdout (honored by every format). The GitHub Action passes `--no-fail-on-findings` when its `fail-on-findings` input is not `"true"`, checks out full history when `base` is set and unshallows/fetches the `base` ref when needed, rejects enabled custom adapters unless `allow-custom-adapters` is `"true"`, and downloads the pinned binaries by default (`download-binaries: "true"`, skipped when the config enables only alternative/custom adapters). The GitHub Action uploads the resulting SARIF (the `sarif`/`both` formats) to code scanning by default (`upload-sarif: "true"`; set it to `"false"` to opt out), warning instead of failing when the upload is not permitted.

See [providers](providers.md) for inputs that cannot be checked and [configuration](configuration.md) for the settings behind these behaviors.
