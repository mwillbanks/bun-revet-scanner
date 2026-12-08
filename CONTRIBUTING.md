# Contributing

Use Bun 1.4.5. Run `bun ci` to install the locked dependencies. Run `bun run format` and
`bun run verify` before requesting review. For agent diagnostics, run
`AGENT=1 bun check --no-script -p apps/security-scanner` or replace the project with `apps/docs`.

Use virtual time and deferred completion in unit tests. Name real process and network tests
`*.integration.test.ts`. Add docs to the native docs workspace, and test both Pages base paths.

## Releases

Release Please manages the scanner workspace version and opens a release PR. Review and update
`CHANGELOG.md` in that PR. After merge, the workflow validates the tagged source, packs and
qualifies it, then publishes the same archive through npm trusted publishing with provenance.

Enable GitHub Actions for Pages and immutable GitHub releases. Authorize Release Please to
create pull requests. Configure npm trusted publishing for `mwillbanks/bun-revet-scanner`,
workflow `release.yml`, and allow direct publish.

For the first publication, wait for CI on the exact commit. Create the matching draft GitHub
release and tag. Run Release with `qualify_only` to obtain the tested archive. If the npm package
does not yet exist, an authenticated maintainer must publish that archive once using npm's first
publication flow. Then add the trusted publisher and rerun Release. The workflow verifies that
the existing package matches the archive before publishing the immutable GitHub release.
Never add a long-lived npm token to this repository's CI.
