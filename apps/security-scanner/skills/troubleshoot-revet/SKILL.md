---
name: troubleshoot-revet
description: Diagnose blocked Bun installs, scanner coverage failures, and Revet provider or TLS issues without bypassing security policy.
metadata:
  library: "@mwillbanks/bun-revet-scanner"
  library_version: "0.4.1" # x-release-please-version
---

# Troubleshoot scanner results

Use this skill when Bun reports an advisory or Revet cannot establish coverage.

1. Distinguish a known finding from a provider outage. Preserve both kinds of evidence in reporting.
2. Treat a warning as blocking in noninteractive Bun installs. Do not weaken policy, skip the scanner, ignore certificate checks, or expose credentials to get a passing install.
3. Verify package provenance and enabled providers. Check the current policy before assuming a successful provider satisfies coverage.
4. Verify fixes with a full Bun installation in the intended CI conditions.
5. For `scan`/`hook` failures, check the binary first: the scanner resolves the tool from its per-platform cache, then from PATH. If the tool is missing, run `scan --download-binaries` (pinned betterleaks/opengrep) or install the tool from PATH. Check `--kind`, `--changed`/`--files`, and that `revet-scanner.toml` enables the adapter in the configured policy tree.
6. For a missing expected finding or a timeout on a large lockfile, check `revet-scanner.toml` first: `exclude_paths` / `ignores` / `[[dependency_ignores]]` suppress findings (see `suppressedFindings` in JSON output), and verification has its own budget (`verification_timeout_ms`, `verification_workers` defaults to the number of logical CPUs) separate from the provider deadline (`global_timeout_ms`, `max_workers` defaults to the number of logical CPUs). External betterleaks config (`.betterleaks.toml` / `BETTERLEAKS_CONFIG`) is not read; migrate its rules into `revet-scanner.toml`.
7. If `init` exits demanding an interactive terminal, stdin or stdout is not a TTY. Run it in a terminal, preview with `init --dry-run`, or edit `revet-scanner.toml` directly; do not pipe answers into it.

Read [troubleshooting guidance](references/troubleshooting.md) for specific causes and safe next steps.
