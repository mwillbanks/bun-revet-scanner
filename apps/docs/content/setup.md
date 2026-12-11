# Installation

Use Bun 1.4.5.

## Add the package

```sh
bun add --dev @mwillbanks/bun-revet-scanner
bun run bun-revet-scanner init --dry-run
bun run bun-revet-scanner init
bun install
```

Preview first with `init --dry-run`: it prints the planned adapters, policy, tokens, telemetry, and files without prompting or writing anything, and it works in a noninteractive shell. A real `init` requires an interactive terminal (stdin and stdout both TTYs); in a script, use `--dry-run` instead. Run `bun install` afterwards so the hook is wired up and the new dependency takes effect. Installing the package before configuring the hook matters because `init` runs from the installed package.

## What `init` asks, in order

Press Enter at a prompt to keep the current choice shown in brackets.

1. **Dependency adapters** — `Enabled adapters: socket, osv, npm (comma-separated) [<current>]:`. Enter a comma-separated subset, or Enter to keep the current set.
2. **Dependency policy** — `Policy: fallback-tree, quorum, all-required, any [<current>]:`. If you choose `quorum`, it next asks `Required providers (1-<count>) [<current>]:` — how many enabled providers must complete.
3. **Secret scanning** — `Configure secret scanning? [y/N]`. Only if you answer yes does it ask `Enabled secret-scanning adapters: betterleaks, kingfisher, trufflehog (comma-separated) [<current>]:`.
4. **Code scanning** — `Configure code scanning? [y/N]`. Only if you answer yes does it ask `Enabled code-scanning adapters: opengrep, semgrep, bearer, codex-security (comma-separated) [<current>]:`.
5. **Socket token** (only when Socket is enabled) — `Socket API token (optional, input hidden; Enter to skip):`. The input is not echoed. Enter skips without replacing any stored token. The token goes to your system credential store through Bun.secrets (service `bun-revet-scanner`); TOML stores only the key name — an existing Socket key name is kept, otherwise `socket_token`.
6. **Telemetry** — `Enable OTLP telemetry? [y/N]` (or `[Y/n]` when already enabled). If enabled, it asks for an HTTPS OTLP endpoint (Enter keeps a configured endpoint).
7. **Agent Skills** — `Set up Revet Agent Skills with TanStack Intent? [y/N]`. This is a separate opt-in; nothing is installed unless you confirm.

`init` then prints a preview (enabled adapters per scanner, policy, token storage, telemetry state, Intent install, and the files it will create or update) and asks `Apply these changes? [y/N]`. Nothing is written until you confirm. If everything already matches, it reports that Bun Revet Scanner is already configured.

> Adapter caveat: `kingfisher`, `trufflehog`, `semgrep`, `bearer`, and `codex-security` are recognized configuration names, but Bun Revet Scanner ships no built-in implementation for them today — only `betterleaks` (secrets) and `opengrep` (code) load. Enabling an alternative adapter makes that runner fail to load, which the policy then treats as a failed adapter rather than a clean result. See [Secret scanning](secrets.md) and [Code scanning](code.md).

## What `init` writes

- `revet-scanner.toml`: the selected `[policy]` (and `quorum_min` for quorum), `[adapters.socket]` / `[adapters.osv]` / `[adapters.npm]` enabled flags, and — when you opted into secret or code scanning — `[secret_scanning.adapters.<name>]` (betterleaks, kingfisher, trufflehog) / `[code_scanning.adapters.<name>]` (opengrep, semgrep, bearer, codex-security) enabled flags. A changed telemetry choice writes `[telemetry]`. Unrelated values, comments, and any explicit fallback tree are preserved; use explicit TOML tables, because inline or dotted syntax can conflict with the tables setup edits. If an explicit tree requires an adapter you disable, choose another policy or edit the tree first. Setup does not install packages (beyond the optional Intent install below) or replace another scanner.
- `bunfig.toml`: the hook registration

```toml
[install.security]
scanner = "@mwillbanks/bun-revet-scanner"
```

- The optional Socket token, to the system credential store — never to TOML.

## Optional telemetry and Agent Skills

Telemetry is off by default. Enable it during setup to enter an HTTPS OTLP collector. Disable it to stop exports without changing scanner decisions. See [telemetry](telemetry.md).

Bun Revet Scanner ships Agent Skills in its package without a runtime Intent dependency. If you opt into skills **and confirm**, setup installs TanStack Intent as a project development dependency with Bun, without lifecycle scripts. It adds exact Bun Revet Scanner skill IDs to the Intent allowlist, preserves `intent.exclude`, and adds scoped guidance to `AGENTS.md` without installing editor hooks.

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

## Next steps per scanner

Dependency scanning runs through the installer hook above; you can also scan the lockfile explicitly:

```sh
bun run bun-revet-scanner scan --kind deps
```

Secret and code scanning are explicit `scan` commands (the package also ships the `hook` subcommand below):

```sh
bun run bun-revet-scanner scan --kind secrets --changed main
bun run bun-revet-scanner scan --kind code
```

SARIF output defaults to stdout in agents and CI (`AI_AGENT=1` / `CI=true`) and in other noninteractive runs, otherwise — only in an interactive terminal — to `.revet/sarif/<kind>-<timestamp>.sarif`. Use `--output <path>` to force a path (also honored by `--format json`, which emits a single valid JSON document of findings and scan metadata), and `--download-binaries` to fetch pinned binaries (betterleaks, opengrep). An empty `--changed`/`--files`/`--staged` selection is a clean no-op: no adapter runs and the scan succeeds with no findings. See [Dependency scanning](dependencies.md), [Secret scanning](secrets.md), and [Code scanning](code.md).

Install a git hook for changed-files scans:

```sh
bun run bun-revet-scanner hook install --kind code --mode pre-commit
bun run bun-revet-scanner hook install --kind secrets --mode pre-push
```

## GitHub Action

A reusable composite action ships in the repository at `action.yml`. It checks out the repo, installs Bun, installs the action bundle's own dependencies under `$GITHUB_ACTION_PATH` with lifecycle scripts disabled (never the consuming repo's), checks out full history when `base` is set (depth 1 otherwise) and fetches/unshallows the `base` ref/history in the scan step when needed so a shallow checkout can resolve the merge-base with `main`, requests the pinned binaries by default (`download-binaries: "true"`, skipped when `revet-scanner.toml` enables only alternative/custom adapters), runs the scan with `$GITHUB_WORKSPACE` as the scan root, and writes the selected output to `revet-results.sarif` — SARIF with the default `sarif` format (and with `both`), or a JSON document with `format: json`:

```yaml
uses: mwillbanks/bun-revet-scanner@v0
with:
  kind: code
  base: main
  format: sarif
```

By default (`upload-sarif: "true"`), the action uploads `revet-results.sarif` to GitHub code scanning under the per-kind category `bun-revet-scanner-<kind>` for the `sarif`/`both` formats (skipped for `json`); grant `security-events: write` or the upload warns and continues without failing the job. `annotate: "true"` (the default) emits a GitHub workflow annotation per finding on pull requests/checks. Fatal findings still fail the job after upload and annotations (deferred fail).

### Use the installed scanner

By default the action uses its bundled scanner. Set `use-installed-scanner: "true"` to select the version from your lockfile. Add `@mwillbanks/bun-revet-scanner` as a workspace-root dependency and commit the lockfile.

Check out the revision you want to scan in `GITHUB_WORKSPACE`. If you set `base`, fetch enough history and make the comparison ref available. Use Bun 1.4.5 and install before calling the action. This Linux example uses full history and an empty Bun config for the install. Replace `<action-commit>` with an immutable commit that includes this input.

```yaml
steps:
  - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
    with:
      fetch-depth: 0
      persist-credentials: false
  - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0
    with:
      bun-version: "1.4.5"
  - run: bun install --frozen-lockfile --ignore-scripts --config=/dev/null --no-env-file
  - uses: mwillbanks/bun-revet-scanner@<action-commit>
    with:
      use-installed-scanner: "true"
      base: main
```

Installed mode skips the action's checkout and dependency installation. It runs `node_modules/@mwillbanks/bun-revet-scanner/src/cli.ts` directly with the action's Bun config and tsconfig, so a checked-out tsconfig cannot redirect the scanner's imports; the repository's tsconfig applies only when `allow-custom-adapters: "true"` is set. Bun does not load dotenv files or auto-install dependencies for this scan. The CLI still reads `revet-scanner.toml` from the checked-out revision. The action keeps the same scan options, annotations, SARIF upload, and exit handling.

Use a package version that supports the action's scan options. In particular, its `scan --help` must list `--no-custom-adapters` for the default adapter restriction. Version 0.4.1 does not support this flag. The action fails if the CLI is missing or does not support that restriction. Upgrade the installed package or use the bundled scanner. Set `allow-custom-adapters: "true"` only when you intend to run executable adapters from trusted configuration.

Installed mode executes project-selected package code. Trust the dependency declarations, lockfile, and installed package and its dependencies. A frozen install with scripts disabled limits installation behavior but does not make the installed code trustworthy. Keep bundled mode for untrusted pull requests whose dependency inputs have not been reviewed. The action's Bun config and tsconfig govern runtime startup; they do not override the repository's scan policy.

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

### Trusted custom adapters

The GitHub Action rejects enabled custom adapters by default, before it imports adapter modules.
Set `allow-custom-adapters: "true"` only when you trust the repository configuration and its adapter modules.
The CLI provides `--no-custom-adapters` for the same restriction in other CI workflows.
