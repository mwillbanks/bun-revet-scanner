---
name: configure-revet
description: Configure Bun Revet Scanner during installation, choose adapter coverage, or update an existing scanner policy safely.
metadata:
  library: "@mwillbanks/bun-revet-scanner"
  library_version: "0.3.1" # x-release-please-version
---

# Configure Bun Revet Scanner

Use this skill when setting up or changing scanner configuration. For failed installs, load the separate troubleshooting skill instead.

1. Use Bun 1.4.5 and inspect `bunfig.toml`, `revet-scanner.toml`, and the root `package.json`.
2. Run `bun run bun-revet-scanner init --dry-run` before changing an existing installation. Select adapters and a policy with interactive `init`. Never store token values in project files.
3. Choose between fail-open and fail-closed based on the project's coverage requirements. Do not change the policy to bypass a known advisory.
4. Verify with a full `bun install`; a targeted add or update does not necessarily cover the entire installation set.
5. For code or secret scanning, configure `[secret_scanning]` / `[code_scanning]` with per-kind adapters and policies. Validate the policy tree uses enabled adapters.
6. For changed-files secret scanning, run `bun run bun-revet-scanner scan --kind secrets --changed main`, using `--kind code` for a code scan instead, `--files <list>` for an explicit file list, or `--staged` to scan exactly what is staged in the index. Install a hook with a concrete command such as `bun run bun-revet-scanner hook install --kind secrets --mode pre-commit`; pass `--mode pre-push` for a pre-push hook, and `--kind code` for a code-scanning hook.

Read [configuration and policy](references/configuration.md) only when choosing provider coverage or reviewing configuration.
