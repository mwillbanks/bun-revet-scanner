# Installation

Use Bun 1.4.5.

## Add the package

```sh
bun add --dev @mwillbanks/bun-revet-scanner
bun run bun-revet-scanner init --dry-run
bun run bun-revet-scanner init
```

Choose the built-in adapters and policy at the prompts. For quorum, choose how many enabled providers must complete. Press Enter to keep the current choice. If you enable Socket, you can enter an optional API token at a hidden prompt. Press Enter to skip it without replacing any stored token. Review the preview before confirming. Run `--dry-run` to preview the current choices without prompts or writes. Install the package before configuring the hook.

The resulting Bun configuration contains:

```toml
[install.security]
scanner = "@mwillbanks/bun-revet-scanner"
```

The initializer writes the selected policy and adapter flags to `revet-scanner.toml`. It preserves unrelated values, comments, and any explicit fallback tree. If that tree requires an adapter you disable, choose another policy or edit the tree first. Use explicit TOML tables for the settings setup edits. The token goes to your system credential store through Bun.secrets. TOML stores only the key name. Setup keeps an existing Socket key name or uses `socket_token`. Setup does not install packages or replace another scanner.

## Optional telemetry and Agent Skills

Telemetry is off by default. Enable it during setup to enter an HTTPS OTLP collector. Disable it to stop exports without changing scanner decisions.

Bun Revet Scanner ships Agent Skills in its package without a runtime Intent dependency. If you opt into skills, setup installs TanStack Intent as a project development dependency after confirmation. It adds exact Bun Revet Scanner skill IDs to the Intent allowlist, preserves `intent.exclude`, and adds scoped guidance to `AGENTS.md` without installing editor hooks.

```sh
bun run bun-revet-scanner skills list
bun run bun-revet-scanner skills load @mwillbanks/bun-revet-scanner#configure-revet
```

Load the configuration skill for setup, or `@mwillbanks/bun-revet-scanner#troubleshoot-revet` for a failed install. Intent reads installed package metadata and skill text without running dependency code. Review the allowlist and exclusions when updating dependencies. Treat editor hooks as convenience, not a security boundary.

## Run the hook

```sh
bun install
```

A full install sends Bun's complete installation set through its scanner hook. Targeted add and update commands can send only the changed dependency closure.

## Bun safeguards

Keep a minimum release age in `bunfig.toml`:

```toml
[install]
minimumReleaseAge = 86400
```

Use Bun's `trustedDependencies` for permitted lifecycle scripts. These installer safeguards are separate from vulnerability feeds.

## Command output

Use `--color=auto`, `--color=always`, or `--color=never`. Automatic color honors terminal detection and `NO_COLOR`. Use `--help` and `--version` for command details.

See [policy and CI](policy.md) before enabling the hook in automated installations.
