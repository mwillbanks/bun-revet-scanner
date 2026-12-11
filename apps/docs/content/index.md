# Bun Revet Scanner

Bun Revet Scanner checks npm dependencies during Bun installs and scans repositories for exposed secrets and code security findings. The three scanners share one configuration file, one CLI, and SARIF reporting.

[Install the scanner](setup.md), then pick the scanner you need: [dependency scanning](dependencies.md), [secret scanning](secrets.md), or [code scanning](code.md).

## What it protects

At install time, known vulnerability and supply-chain findings can stop an installation before untrusted packages land. Separately, the `scan` command checks a repository for committed secrets and code-security findings, locally, in a git hook, or in CI. The scanner preserves provider findings when other providers fail. A completed scan is not a guarantee that a dependency, a commit, or a codebase is safe.

## Native Bun

The scanner and this static documentation build use Bun 1.4.5. Bun supplies workspaces, tests, TypeScript checks, workers, SQLite, TOML, and bundling. The documentation works without JavaScript; JavaScript adds local search.

## Start here

- [Installation](setup.md): add the package and run `init`. `init` asks about dependency providers and policy, whether to configure secret scanning and code scanning (choosing their adapters separately), plus telemetry and Agent Skills.
- [Dependency scanning](dependencies.md): install-time screening with Socket, OSV, and npm.
- [Secret scanning](secrets.md): betterleaks-backed `scan --kind secrets`, hooks, and the GitHub Action.
- [Code scanning](code.md): opengrep-backed `scan --kind code`, hooks, and the GitHub Action.
- [Configuration](configuration.md): settings, precedence, and secrets for all three scanners.
- [Plugins](plugins.md): custom dependency providers and secret/code adapters.
- [Privacy](privacy.md): what leaves your machine.
- [Troubleshooting](troubleshooting.md): installation and service failures.

## Common questions

### Does Bun Revet Scanner check dependencies before they are installed?

Yes. Once configured in Bun's install security hook, it checks eligible public npm dependencies and can block installation when findings meet your policy. [Configure dependency scanning](dependencies.md).

### Can I run secret and code scans in GitHub Actions?

Yes. The GitHub Action can scan for secrets or run static code analysis, annotate pull requests, and upload SARIF to GitHub code scanning when the workflow has permission. See the [secret scanning](secrets.md#github-action) and [code scanning](code.md#github-action) examples.
