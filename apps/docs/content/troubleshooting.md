# Troubleshooting

## The hook does not load

Confirm Bun 1.4.5, the installed `@mwillbanks/bun-revet-scanner` dependency, and the `[install.security]` entry. Run the initializer with `--dry-run` to inspect setup without changing files.

## CI stops on a warning

Bun blocks warning advisories in a noninteractive installation. Review the advisory and configured policy; do not assume a warning is a successful CI result.

## A provider is unavailable

Read the sanitized coverage diagnostic. Check network access, TLS 1.3 support, and credentials when configured. Fail-open still returns known findings. Fail-closed blocks incomplete coverage.

## Socket authentication fails

Verify the configured secret or supported Socket credential setup. Free mode requires no token. Do not paste tokens into issue reports.

## A package is uncovered

Private or non-registry inputs cannot be represented as a public npm package and exact version. Bun Revet Scanner reports incomplete coverage rather than submitting private data or asserting safety.

## Cache or telemetry fails

Cache failure causes uncached scanning. Collector failure does not fail the installation. Review collector URL and secret configuration locally.

## Report a defect

Include Bun version, Bun Revet Scanner version, sanitized configuration, command, and expected behavior. Exclude tokens, private package names, URLs containing credentials, and local sensitive paths. Use the private reporting process in `SECURITY.md` for vulnerabilities.
