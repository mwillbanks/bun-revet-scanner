---
title: "Install the scanner"
description: "Install Bun Revet Scanner, configure dependency providers and scan policy, then run dependency, secret, and code checks from the CLI."
---

# Install the scanner

Use Bun 1.4.5 or newer.

## 1. Add the package

```sh
bun add --dev @mwillbanks/bun-revet-scanner
```

## 2. Configure it

Run the guided setup in a terminal:

```sh
bun run bun-revet-scanner init --dry-run
bun run bun-revet-scanner init
```

The preview never writes files. Interactive setup asks which adapters and policy to use, whether to enable telemetry or Agent Skills, and whether to apply the changes. It writes `revet-scanner.toml` and sets `[install.security].scanner` in `bunfig.toml`. It preserves unrelated configuration.

For CI or agents, pass choices as flags:

```sh
bun run bun-revet-scanner init --yes \
  --adapters socket,osv,npm --policy fallback-tree \
  --secret-adapters betterleaks --code-adapters opengrep
```

Use `--quorum <count>` with `--policy quorum`. Use `--telemetry-endpoint <https-url>` or `--no-telemetry`. Add `--intent` to set up Agent Skills. The same flags work with `--dry-run` for a noninteractive preview.

> Named adapters have built-in runners. Alternatives may need downloaded binaries or credentials. Custom adapters require trusted plugins; Codex Security sends source to its configured model provider when enabled.

## 3. Run a scan

```sh
bun install
bun run bun-revet-scanner scan --kind deps
bun run bun-revet-scanner scan --kind secrets --staged --download-binaries
bun run bun-revet-scanner scan --kind code --changed main --download-binaries
```

The install hook checks dependencies before Bun installs them. The other commands scan selected files. `--staged` reads the Git index; `--changed <ref>` compares commits. Use `--format sarif --output <path>` for CI results.

## Use the installed scanner

In a trusted GitHub Actions checkout, declare the scanner as a root development dependency and run `bun ci --ignore-scripts` before the local action. Set `use-installed-scanner: true` to reuse that package instead of installing a separate action bundle. The action requires a compatible CLI with `--no-custom-adapters` support. Keep the lockfile pinned and grant `security-events: write` only to the job that uploads SARIF.

## Next steps

- [Choose dependency providers](providers.md) and [set policy](policy.md).
- [Install Git hooks](hooks.md) for local checks.
- [Configure scanning](configuration.md) or [troubleshoot failures](troubleshooting.md).
- [Review privacy](privacy.md) before enabling telemetry.
