# Contributing

Use Bun 1.5.0. Run `bun ci` to install the locked dependencies. Run `bun run format` and
`bun run verify` before requesting review. For agent diagnostics, run
`AGENT=1 bun check --no-script -p apps/security-scanner` or replace the project with `apps/docs`.

Install Vale 3.26.0 with `mise install`, then run `vale sync`. Install hk 2.16.0 and run `hk install` to activate commit-msg, pre-commit, and pre-push checks. Run `hk check --all` before review. The Git hooks use the same checks as CI. See the [hook guide](apps/docs/content/hooks.md) for other managers.

Use virtual time and deferred completion in unit tests. Name real process and network tests
`*.integration.test.ts`. Add docs to the Bun-built React/Fumadocs workspace, and test both Pages base paths.

## Releases

Release Please manages the scanner workspace version from Conventional Commit history and
opens a release candidate PR on `main` (titled `chore: release bun-revet-scanner X.Y.Z`).
It never rewrites the changelog (`skip-changelog`): entries are curated by hand. While a
candidate PR is open, Release Please leaves its branch untouched; merge `main` into the
candidate when it needs newer changes.

Every change PR records its entry in the same PR:

- Add one concise entry per full PR to `CHANGELOG.md` under `[Unreleased]`, grouped under
  `###` headings.
- Mirror the entry in the docs release notes (`apps/docs/content/releases.md`) with more
  detail. Docs deploy on every push to `main`, so the unreleased docs section previews the
  next release.
- Keep squash-merge PR titles conventional (`feat:`, `fix:`, `ci:`, …). A free-text title
  makes Release Please propose the wrong version bump.

The release workflow generates the candidate PR through a Release Please plugin
(`scripts/create-release-pr.ts`) that stamps the `[Unreleased]` placeholders in
`CHANGELOG.md` and the docs release notes with the candidate `## [X.Y.Z] - YYYY-MM-DD`
heading (keeping a fresh empty `[Unreleased]`) inside the Release Please commit itself, so
the candidate needs no follow-up curation commits. Review the stamped entries and date, and
run `bun scripts/release-notes.ts check` (also part of `bun run verify`). Merging the
candidate is the approval gate. Release Please then creates
the tag and a draft GitHub release; the workflow renders the reviewed notes from the tag,
validates the tagged source, packs and qualifies the exact archive, publishes it through
npm trusted publishing with provenance, and only then publishes the GitHub release.

Enable GitHub Actions for Pages and immutable GitHub releases. Authorize Release Please to
create pull requests. Configure npm trusted publishing for `mwillbanks/bun-revet-scanner`,
workflow `release.yml`, and allow direct publish. Never add a long-lived npm token to this
repository's CI.

For the first publication, wait for CI on the exact commit. Create the matching draft GitHub
release and tag. Run Release with `qualify_only` to obtain the tested archive. If the npm package
does not yet exist, an authenticated maintainer must publish that archive once using npm's first
publication flow. Then add the trusted publisher and rerun Release. The workflow verifies that
the existing package matches the archive before publishing the immutable GitHub release.

## Bun 1.5 builds

Run `bun run build:cli` for the experimental AOT and trimmed executable in `dist/bun-revet-scanner`.
Run `bun run build:library` for JavaScript and declarations in `apps/security-scanner/dist`.
