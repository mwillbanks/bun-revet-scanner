import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.ts";

const roots: string[] = [];
function project(): string {
  const root = mkdtempSync(join(tmpdir(), "revet-cli-scan-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("scan subcommand", () => {
  test("missing --kind is a usage error", async () => {
    const root = project();
    const code = await main(["scan"], root);
    expect(code).toBe(2);
  });

  test("unknown flag is a usage error", async () => {
    const root = project();
    const code = await main(["scan", "--kind", "secrets", "--bogus"], root);
    expect(code).toBe(2);
  });

  test("unknown kind is a usage error", async () => {
    const root = project();
    const code = await main(["scan", "--kind", "nope"], root);
    expect(code).toBe(2);
  });

  test("scan accepts secrets/code/deps kinds", async () => {
    const root = project();
    // Unknown binary will fail, but the kind itself must parse and reach the
    // scan stage — the process should exit 1 (findings/coverage failure) or 0,
    // never 2.
    for (const kind of ["secrets", "code", "deps"]) {
      const code = await main(["scan", "--kind", kind], root);
      expect(code).not.toBe(2);
    }
  });

  test("--format json parses", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--format", "json"],
      root,
    );
    expect(code).not.toBe(2);
  });

  test("--output with a path parses", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--output", "out.sarif"],
      root,
    );
    expect(code).not.toBe(2);
  });
});
