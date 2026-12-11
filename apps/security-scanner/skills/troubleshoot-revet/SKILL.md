---
name: troubleshoot-revet
description: Diagnose blocked Bun installs, scanner coverage failures, and Revet provider or TLS issues without bypassing security policy.
metadata:
  library: "@mwillbanks/bun-revet-scanner"
  library_version: "0.3.1" # x-release-please-version
---

# Troubleshoot scanner results

Use this skill when Bun reports an advisory or Revet cannot establish coverage.

1. Distinguish a known finding from a provider outage. Preserve both kinds of evidence in reporting.
2. Treat a warning as blocking in noninteractive Bun installs. Do not weaken policy, skip the scanner, ignore certificate checks, or expose credentials to get a passing install.
3. Verify package provenance and enabled providers. Check the current policy before assuming a successful provider satisfies coverage.
4. Verify fixes with a full Bun installation in the intended CI conditions.
5. For `scan`/`hook` failures, check the binary first: the scanner resolves the tool from its per-platform cache, then from PATH. If the tool is missing, run `scan --download-binaries` (pinned betterleaks/opengrep) or install the tool from PATH. Check `--kind`, `--changed`/`--files`, and that `revet-scanner.toml` enables the adapter in the configured policy tree.

Read [troubleshooting guidance](references/troubleshooting.md) for specific causes and safe next steps.
