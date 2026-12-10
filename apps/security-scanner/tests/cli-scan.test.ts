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

describe("scan subcommand edge cases", () => {
  test("--help prints usage and exits 0", async () => {
    const root = project();
    const code = await main(["scan", "--help"], root);
    expect(code).toBe(0);
  });

  test("invalid --format is a usage error", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--format", "xml"],
      root,
    );
    expect(code).toBe(2);
  });

  test("--changed and --files together are a usage error", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--changed", "main", "--files", "a.ts"],
      root,
    );
    expect(code).toBe(2);
  });

  test("--files with the deps kind is a usage error", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "deps", "--files", "a.ts"],
      root,
    );
    expect(code).toBe(2);
  });

  test("hook install/uninstall round trip", async () => {
    const root = project();
    const install = await main(
      ["hook", "install", "--kind", "secrets", "--mode", "pre-commit"],
      root,
    );
    expect(install).toBe(0);
    const uninstall = await main(
      ["hook", "uninstall", "--kind", "secrets", "--mode", "pre-commit"],
      root,
    );
    expect(uninstall).toBe(0);
  });

  test("hook with unknown subcommand is a usage error", async () => {
    const root = project();
    const code = await main(["hook", "nope", "--kind", "secrets"], root);
    expect(code).toBe(2);
  });

  test("hook with unknown kind is a usage error", async () => {
    const root = project();
    const code = await main(["hook", "install", "--kind", "deps"], root);
    expect(code).toBe(2);
  });

  test("hook with unknown mode is a usage error", async () => {
    const root = project();
    const code = await main(
      ["hook", "install", "--kind", "code", "--mode", "post-merge"],
      root,
    );
    expect(code).toBe(2);
  });

  test("hook install with a non-revet existing hook exits 1", async () => {
    const root = project();
    const { mkdirSync, writeFileSync, chmodSync } = await import("node:fs");
    const { join } = await import("node:path");
    const hooksDir = join(root, ".git", "hooks");
    mkdirSync(hooksDir, { recursive: true });
    const path = join(hooksDir, "pre-commit");
    writeFileSync(path, "#!/bin/sh\necho mine\n");
    chmodSync(path, 0o755);
    const code = await main(
      ["hook", "install", "--kind", "secrets", "--mode", "pre-commit"],
      root,
    );
    expect(code).toBe(1);
  });
});

describe("scan subcommand more paths", () => {
  test("--changed with a non-repo root exits 1", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--changed", "main"],
      root,
    );
    expect(code).toBe(1);
  });

  test("--download-binaries with the deps kind proceeds without tools", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "deps", "--download-binaries"],
      root,
    );
    expect(code).not.toBe(2);
  });

  test("deps with a missing lockfile exits 1", async () => {
    const root = project();
    const code = await main(["scan", "--kind", "deps"], root);
    expect(code).toBe(1);
  });

  test("hook --help prints usage and exits 0", async () => {
    const root = project();
    const code = await main(["hook", "--help"], root);
    expect(code).toBe(0);
  });

  test("hook help subcommand exits 0", async () => {
    const root = project();
    const code = await main(["hook", "help"], root);
    expect(code).toBe(0);
  });
});
