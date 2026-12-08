---
name: troubleshoot-revet
description: Diagnose blocked Bun installs, scanner coverage failures, and Revet provider or TLS issues without bypassing security policy.
metadata:
  library: "@mwillbanks/bun-revet-scanner"
  library_version: "0.1.0" # x-release-please-version
---

# Troubleshoot scanner results

Use this skill when Bun reports an advisory or Revet cannot establish coverage.

1. Distinguish a known finding from a provider outage. Preserve both kinds of evidence in reporting.
2. Treat a warning as blocking in noninteractive Bun installs. Do not weaken policy, skip the scanner, ignore certificate checks, or expose credentials to get a passing install.
3. Verify package provenance and enabled providers. Check the current policy before assuming a successful provider satisfies coverage.
4. Verify fixes with a full Bun installation in the intended CI conditions.

Read [troubleshooting guidance](references/troubleshooting.md) for specific causes and safe next steps.
