# Repository instructions

Use Bun 1.4.5. Keep the runtime Bun-native. Run `bun ci`, `bun run format`, and `bun run verify`.
For focused diagnostics use `AGENT=1 bun check --no-script -p apps/security-scanner` or the docs project.

The installer hook composes config, policy, cache, and worker execution. Provider code runs in workers and
does not own policy. Keep TLS checks in the shared transport and vendor worker guards. Do not run
untrusted plugins. The documentation build must not import scanner runtime code.

Write behavioral tests for public outcomes and error paths. Maintain at least 95% line and function
coverage for authored scanner code, with deterministic unit tests for core behavior. AI agents
must prefix test commands with `AGENT=1` for agent-oriented output, for example
`AGENT=1 bun run test:unit`. Validate versioned package skills with `bun run skills:check`.

Use virtual clocks or deferred completion in unit tests and helpers. Keep tests that start a real
server or process in the integration suite. Keep credentials and raw provider errors out of output.
Do not publish packages, change repository settings, or deploy Pages without authorization.

Release Please proposes releases from Conventional Commit history, so keep squash-merge PR
titles conventional (`feat:`, `fix:`, `ci:`, …); a free-text squash title silently downgrades
the proposed version bump. Only commits touching `apps/security-scanner` count toward the
release candidate, so a change that must trigger a release needs a conventional commit in
that path; when history was already lost (for example PR #7), pin the version with a
`Release-As: X.Y.Z` footer in the branch commit body (squash merges here preserve the branch
commit message, not the PR body). A `fix` title is honest even then: `Release-As` overrides
the derived bump, so never label a fix as `feat` just to force a minor version.

## Release checklist

- Record user-facing changes in `CHANGELOG.md` under `[Unreleased]` in the same PR as the
  change: one concise entry per full PR, grouped under `###` headings. Never leave a merged
  PR without an entry.
- Mirror every `[Unreleased]` changelog entry in the docs release notes
  (`apps/docs/content/releases.md`), where the unreleased entries may carry more detail.
  A push to `main` republishes the docs, so the unreleased docs section is the public
  preview of the next release.
- The release workflow's plugin (`scripts/create-release-pr.ts`, modeled on zenlev) stamps
  the `[Unreleased]` placeholders in `CHANGELOG.md` and the docs release notes with the
  candidate `## [X.Y.Z] - YYYY-MM-DD` heading inside the Release Please commit itself, so
  the candidate branch is a pure Release Please artifact based on current `main` — never
  push curation commits to it from a separate workflow. Review the stamped entries and date
  before merging. Release Please leaves the candidate branch in place while the PR is open;
  merge `main` into the candidate when it needs newer changes.
- Run `bun scripts/release-notes.ts check` on the release candidate (it also runs as part of
  `bun run verify`). Do not configure Release Please to rewrite reviewed sources
  (`skip-changelog` stays on).
- Merging the release PR is the approval gate: Release Please then creates the tag and a
  draft GitHub release, and the workflow renders the reviewed notes from the tag, qualifies
  the exact archive, publishes it to npm through trusted publishing with provenance, and
  only then publishes the GitHub release. Never add a long-lived npm token.
