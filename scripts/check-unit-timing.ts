import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = await mkdtemp(join(tmpdir(), "revet-lint-proof-"));
try {
  const pluginPath = new URL("./unit-timing-rule.mjs", import.meta.url)
    .pathname;
  const config = join(directory, ".oxlintrc.json");
  await Bun.write(
    config,
    JSON.stringify({
      jsPlugins: [pluginPath],
      rules: { "revet-tests/no-real-time": "error" },
    }),
  );
  const samples = {
    accepted: [
      'new Date("2026-01-01");',
      "const now = () => 1234; now();",
      "const gate = Promise.withResolvers(); gate.resolve(1);",
    ],
    rejected: [
      "const wait = globalThis['setTimeout']; wait(fn, 1);",
      "const { setInterval: repeat } = globalThis; repeat(fn, 1);",
      "const timers = await import('node:timers/promises'); await timers.setTimeout(1);",
      "const date = Date; date.now();",
      "const deadline = AbortSignal.timeout; deadline(5);",
      "const { timeout: deadline } = AbortSignal; deadline(5);",
      "const abort = AbortSignal; abort.timeout(5);",
      "new Date();",
      "const clock = performance; clock.now();",
      "const { hrtime: read } = process; read();",
      "await import('./tls.integration.fixture');",
    ],
  };
  for (const [kind, fixtures] of Object.entries(samples)) {
    const paths = await Promise.all(
      fixtures.map(async (source, index) => {
        const path = join(directory, kind + "-" + index + ".ts");
        await Bun.write(path, source);
        return path;
      }),
    );
    const result = Bun.spawnSync(
      [
        join(import.meta.dir, "../node_modules/.bin/oxlint"),
        "-c",
        config,
        "--format",
        "json",
        ...paths,
      ],
      { cwd: directory },
    );
    const diagnostics = JSON.parse(result.stdout.toString()).diagnostics as {
      filename: string;
      code: string;
    }[];
    const matching = diagnostics.filter((entry) =>
      entry.code.includes("no-real-time"),
    );
    assert.equal(
      new Set(matching.map((item) => item.filename)).size,
      kind === "accepted" ? 0 : fixtures.length,
      JSON.stringify(diagnostics),
    );
    assert.equal(
      result.exitCode,
      kind === "accepted" ? 0 : 1,
      result.stderr.toString(),
    );
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
