import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  main,
  materializeStagedSnapshot,
  parseNulSeparated,
} from "../src/cli.ts";

const roots: string[] = [];
function project(): string {
  const root = mkdtempSync(join(tmpdir(), "revet-cli-scan-"));
  roots.push(root);
  return root;
}

function git(root: string, ...args: string[]): void {
  execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
}

function initGit(root: string): void {
  git(root, "init", "-q");
  git(root, "config", "user.email", "test@example.invalid");
  git(root, "config", "user.name", "Revet Test");
  git(root, "config", "commit.gpgsign", "false");
}

function commitFile(root: string, name: string, content: string): void {
  writeFileSync(join(root, name), content);
  git(root, "add", name);
  git(root, "commit", "-q", "-m", "seed");
}

async function captureConsole(
  run: () => Promise<number>,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const originalLog = console.log;
  const originalError = console.error;
  const stdout: string[] = [];
  const stderr: string[] = [];
  console.log = (...args: unknown[]) => {
    stdout.push(args.map(String).join(" "));
  };
  console.error = (...args: unknown[]) => {
    stderr.push(args.map(String).join(" "));
  };
  try {
    const code = await run();
    return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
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

  test("--output with a path parses and writes under root", async () => {
    const root = project();
    const output = join(root, "out.sarif");
    const code = await main(
      ["scan", "--kind", "secrets", "--output", output],
      root,
    );
    expect(code).not.toBe(2);
    expect(existsSync(output)).toBe(true);
    const parsed = JSON.parse(readFileSync(output, "utf8")) as {
      version?: string;
    };
    expect(parsed.version).toBe("2.1.0");
  });

  test("empty --files is a clean no-op (adapters not invoked)", async () => {
    const root = project();
    for (const files of ["", "  \n  "]) {
      const code = await main(
        ["scan", "--kind", "secrets", "--files", files],
        root,
      );
      expect(code).toBe(0);
    }
  });

  test("empty --changed is a clean no-op", async () => {
    const root = project();
    initGit(root);
    commitFile(root, "a.ts", "export const a = 1;\n");
    const code = await main(
      ["scan", "--kind", "secrets", "--changed", "HEAD"],
      root,
    );
    expect(code).toBe(0);
  });

  test("--staged with nothing staged is a clean no-op", async () => {
    const root = project();
    initGit(root);
    commitFile(root, "a.ts", "export const a = 1;\n");
    const code = await main(["scan", "--kind", "secrets", "--staged"], root);
    expect(code).toBe(0);
  });

  test("--staged and --files together are a usage error", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--staged", "--files", "a.ts"],
      root,
    );
    expect(code).toBe(2);
  });

  test("materializeStagedSnapshot captures index content, not the working tree", async () => {
    const root = project();
    initGit(root);
    commitFile(root, "a.ts", "export const a = 1;\n");
    writeFileSync(join(root, "secret.ts"), "const token = 'staged-secret';\n");
    git(root, "add", "secret.ts");
    // Working-tree edit after staging must not leak into the snapshot.
    writeFileSync(join(root, "secret.ts"), "const token = 'clean';\n");
    const snapshot = await materializeStagedSnapshot(root);
    try {
      expect(snapshot.files).toEqual(["secret.ts"]);
      expect(readFileSync(join(snapshot.dir, "secret.ts"), "utf8")).toContain(
        "staged-secret",
      );
      expect(
        readFileSync(join(snapshot.dir, "secret.ts"), "utf8"),
      ).not.toContain("clean");
    } finally {
      snapshot.cleanup();
    }
    expect(existsSync(snapshot.dir)).toBe(false);
  });

  test("parseNulSeparated handles -z output", () => {
    expect(parseNulSeparated("a.ts\0dir/b.ts\0")).toEqual(["a.ts", "dir/b.ts"]);
    expect(parseNulSeparated("")).toEqual([]);
  });

  test("SARIF to stdout keeps stdout valid JSON; summary goes to stderr", async () => {
    const root = project();
    const { code, stdout, stderr } = await captureConsole(() =>
      main(
        ["scan", "--kind", "secrets", "--files", "", "--format", "sarif"],
        root,
      ),
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout) as { version?: string; runs?: unknown };
    expect(parsed.version).toBe("2.1.0");
    expect(Array.isArray(parsed.runs)).toBe(true);
    expect(stderr).toContain("0 findings");
  });

  test("--format json emits valid JSON on stdout", async () => {
    const root = project();
    const { code, stdout } = await captureConsole(() =>
      main(
        ["scan", "--kind", "secrets", "--files", "", "--format", "json"],
        root,
      ),
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout) as { findings?: unknown };
    expect(Array.isArray(parsed.findings)).toBe(true);
    expect(parsed.findings).toEqual([]);
  });

  test("--format json honors --output under root", async () => {
    const root = project();
    const output = join(root, "nested", "out.json");
    const code = await main(
      [
        "scan",
        "--kind",
        "secrets",
        "--files",
        "",
        "--format",
        "json",
        "--output",
        output,
      ],
      root,
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(readFileSync(output, "utf8")) as {
      findings?: unknown;
    };
    expect(parsed.findings).toEqual([]);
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

  test("hook install in a non-git directory errors and creates nothing", async () => {
    const root = project();
    const code = await main(
      ["hook", "install", "--kind", "secrets", "--mode", "pre-commit"],
      root,
    );
    expect(code).toBe(1);
    expect(existsSync(join(root, ".git"))).toBe(false);
  });

  test("hook install/uninstall round trip", async () => {
    const root = project();
    initGit(root);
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
    initGit(root);
    const { chmodSync } = await import("node:fs");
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
