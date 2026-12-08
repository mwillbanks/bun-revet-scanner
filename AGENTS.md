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
