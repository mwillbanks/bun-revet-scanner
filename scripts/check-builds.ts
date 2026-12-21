import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cli = resolve("dist/bun-revet-scanner");
const library = resolve("apps/security-scanner/dist/index.js");
const cwd = await mkdtemp(join(tmpdir(), "revet-build-"));
try {
  await Bun.write(
    join(cwd, "package.json"),
    JSON.stringify({ name: "fixture", intent: { skills: [] } }),
  );
  await Bun.write(
    join(cwd, "node_modules/@tanstack/intent/dist/cli.mjs"),
    'console.log("intent-"+process.argv[2])',
  );
  const skills = Bun.spawnSync([cli, "skills", "list"], {
    cwd,
    timeout: 10000,
  });
  assert.equal(skills.exitCode, 0, skills.stderr.toString());
  assert.equal(skills.stdout.toString().trim(), "intent-list");
  const { scanner } = await import(library);
  assert.equal(scanner.version, "1");
  assert.deepEqual(await scanner.scan({ packages: [] }), []);
  if (process.argv.includes("--live")) {
    await Bun.write(
      join(cwd, "bun.lock"),
      JSON.stringify({ packages: { lodash: ["lodash@4.17.20", "", {}, ""] } }),
    );
    await Bun.write(
      join(cwd, "revet-scanner.toml"),
      `fail_mode = "closed"
[adapters.socket]
enabled = false
[adapters.npm]
enabled = false
[adapters.osv]
enabled = false
[adapters.bun-audit]
enabled = true
`,
    );
    const scan = Bun.spawnSync(
      [
        cli,
        "scan",
        "--kind",
        "deps",
        "--format",
        "json",
        "--no-fail-on-findings",
      ],
      { cwd, timeout: 20000 },
    );
    assert.equal(scan.exitCode, 0, scan.stderr.toString());
    assert.match(scan.stdout.toString(), /1106913|Command Injection in lodash/);
  }
} finally {
  await rm(cwd, { recursive: true, force: true });
}
