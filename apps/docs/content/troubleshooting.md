---
title: "Troubleshooting"
description: "Fix scanner setup, missing binaries, provider failures, and dependency coverage issues in Bun or CI."
---

# Troubleshooting

## The hook does not load

Confirm Bun 1.4.5, the installed `@mwillbanks/bun-revet-scanner` dependency, and the `[install.security]` entry. Run the initializer with `--dry-run` to inspect setup without changing files.

## `init` fails in a script or CI

A real `init` needs an interactive terminal (stdin and stdout both TTYs) and stops with a message telling you to use `--dry-run` when that is not available. Preview with `bun run bun-revet-scanner init --dry-run`; apply changes locally in a terminal. Do not pipe answers into `init`—the Socket token prompt is hidden and expects a terminal.

## CI stops on a warning

Bun blocks warning advisories in a noninteractive installation. Review the advisory and configured policy; do not assume a warning is a successful CI result.

## A provider is unavailable

Read the sanitized coverage diagnostic. Check network access, TLS 1.3 support, and credentials when configured. Fail-open still returns known findings. Fail-closed blocks incomplete coverage.

## Missing `betterleaks` or `opengrep` binary

Secret scans need `betterleaks` and code scans need `opengrep`. Without one, that adapter fails and the scan reports incomplete coverage (non-zero exit) rather than a clean pass. Either put the tool on `PATH`, or pass `--download-binaries` to fetch the pinned, checksum-verified build into the binary cache (see [cache](cache.md)). On a platform with no pinned spec, downloading is unavailable and `PATH` is the only option. A stale or corrupt cached binary is detected by checksum verification, discarded, and re-downloaded once when downloads are requested.

For a restricted home directory, set `XDG_CACHE_HOME` to a writable cache location for the downloaded tools and OpenGrep's runtime cache. OpenGrep file logging is off by default in Revet. Set `SEMGREP_LOG_FILE` to a writable path when you need its debug log.

## An alternative adapter is enabled but nothing runs

`kingfisher`, `trufflehog`, `semgrep`, `bearer`, and `codex-security` are recognized in configuration but have no built-in implementation today; only `betterleaks` and `opengrep` load. Enabling an alternative makes that runner fail to load, so the scan is incomplete unless another enabled adapter satisfies the policy—it never produces findings and is never a silent clean result. Disable the alternative (or add a [custom adapter](plugins.md) under the same name's replacement), and check the sanitized diagnostic naming the failed adapter.

## The git hook does not run

Hooks are installed into the directory Git resolves (`git rev-parse --git-path hooks`), which honors `core.hooksPath` and worktrees—check `git config core.hooksPath` if you expected them under `.git/hooks`. The hook script does not rely on `node_modules/.bin` being on `PATH` (Git does not put it there in hooks): it resolves the project-local `node_modules/.bin/bun-revet-scanner` relative to the repository top level and falls back to `bun run bun-revet-scanner`. If the hook still does not fire, confirm it exists and is executable at the resolved path, that it carries the scanner's managed-hook marker, and that the package is installed (`bun install`). Reinstall with `hook install`; a non-Bun-Revet hook at the same path is never overwritten without consent—move it aside manually first.

## SARIF parsing fails on captured stdout

When SARIF owns stdout (agents, CI, noninteractive runs, or `--format sarif`/`both`), stdout carries only the SARIF JSON: the human summary and the JSON document go to stderr. If your parser received a leading summary line, it is reading a merged stream or an older capture—parse stdout alone, or redirect the summary away (`2>/dev/null`). Use `--output <path>` to write SARIF to a file instead. `--format json` writes a single valid JSON document to stdout (or to `--output`), with no summary interleaved.

## An empty `--changed` scan passes with no findings

That is expected, not a missed scan. When `--changed`, `--files`, or `--staged` selects no files, the scan is a clean no-op: no adapter runs, so a missing binary or a broken adapter cannot fail it, and the exit code is success. Check the base ref if you expected files (merge-base semantics, deleted files excluded).

## Socket authentication fails

Verify the configured secret or supported Socket credential setup. Free mode requires no token. Do not paste tokens into issue reports.

## A package is uncovered

Private or non-registry inputs cannot be represented as a public npm package and exact version. Bun Revet Scanner reports incomplete coverage rather than submitting private data or asserting safety.

## Cache or telemetry fails

Cache failure causes uncached scanning. Collector failure does not fail the installation. Review collector URL and secret configuration locally. Remember that secret/code scans are never cached and emit no telemetry—a cache or collector problem cannot explain those runs.

## Report a defect

Include Bun version, Bun Revet Scanner version, sanitized configuration, command, and expected behavior. Exclude tokens, private package names, URLs containing credentials, and local sensitive paths. Use the private reporting process in `SECURITY.md` for vulnerabilities.
