import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main, materializeStagedSnapshot } from "../src/cli.ts";
import { loadConfig } from "../src/config.ts";
import { resolveChangedFiles, scanCode } from "../src/code-scan.ts";
import { hookScript, installHook, uninstallHook } from "../src/hook.ts";

// Integration suite: cases that launch real git (and the generated hook
// script) processes. Unit-only CLI/hook cases live in cli-scan.test.ts and
// hook.test.ts. These tests still run under the full `bun test --bail`
// coverage gate; `test:unit` ignores this file.

const roots: string[] = [];
const ZERO_SHA = "0000000000000000000000000000000000000000";

function project(): string {
  const root = mkdtempSync(join(tmpdir(), "revet-cli-scan-it-"));
  roots.push(root);
  return root;
}

function git(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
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

function hooksDir(root: string): string {
  const dir = join(root, ".git", "hooks");
  mkdirSync(dir, { recursive: true });
  return dir;
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("scan subcommand (git-backed)", () => {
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

  test("--staged outside a git repository exits 1", async () => {
    const root = project();
    const code = await main(["scan", "--kind", "secrets", "--staged"], root);
    expect(code).toBe(1);
  });

  test("--changed with a non-repo root exits 1", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--changed", "main"],
      root,
    );
    expect(code).toBe(1);
  });

  test("code history scans side branches and merge resolutions before deletion", async () => {
    const root = project();
    initGit(root);
    commitFile(root, "a.ts", "base");
    const base = git(root, "rev-parse", "HEAD").trim();
    git(root, "checkout", "-qb", "side");
    commitFile(root, "side file.ts", "side");
    git(root, "checkout", "-q", "-");
    commitFile(root, "a.ts", "main");
    git(root, "merge", "--no-ff", "--no-commit", "side");
    commitFile(root, "merge.ts", "unsafe");
    const merge = git(root, "rev-parse", "HEAD").trim();
    git(root, "rm", "merge.ts", "side file.ts");
    git(root, "commit", "-qm", "remove");
    const head = git(root, "rev-parse", "HEAD").trim();
    const seen: string[] = [];
    const dirs: string[] = [];
    const result = await scanCode(
      "code",
      {
        repoRoot: root,
        commitRange: { base, head },
        signal: new AbortController().signal,
      },
      await loadConfig(root),
      {
        loadAdapter: async () => ({
          name: "opengrep",
          async scan(input) {
            dirs.push(input.repoRoot);
            for (const file of input.files ?? [])
              seen.push(await Bun.file(join(input.repoRoot, file)).text());
            return {
              complete: !input.files?.includes("a.ts"),
              sarif: {},
              findings: input.files?.includes("merge.ts")
                ? [
                    {
                      tool: "opengrep",
                      file: "merge.ts",
                      ruleId: "unsafe",
                      severity: "high",
                      description: "unsafe",
                    },
                  ]
                : [],
            };
          },
        }),
      },
    );
    expect(seen.filter((value) => value === "side")).toHaveLength(2);
    expect(result.findings[0]?.description).toContain(merge);
    expect(JSON.stringify(result.sarif)).toContain(merge);
    expect(seen).toContain("unsafe");
    expect(result.findings).toHaveLength(1);
    expect(result.complete).toBe(false);
    expect(dirs.some((dir) => existsSync(dir))).toBe(false);
    expect(
      await main(["scan", "--kind", "code", "--commits", head], root),
    ).toBe(0);
  });

  test("--commits finds a secret removed before the final revision", async () => {
    const root = project();
    initGit(root);
    commitFile(root, "a.ts", "export const a = 1;\n");
    const base = git(root, "rev-parse", "HEAD").trim();
    commitFile(
      root,
      "token.txt",
      `token = ${"ghp_" + "pBqdYbQhVZ7eYk5WmR9fN2xC8aL4tS6uJ3zK"}\n`,
    );
    rmSync(join(root, "token.txt"));
    git(root, "add", "-u");
    git(root, "commit", "-q", "-m", "remove token");
    const head = git(root, "rev-parse", "HEAD").trim();
    expect(
      await main(
        [
          "scan",
          "--kind",
          "secrets",
          "--changed",
          base,
          "--changed-head",
          head,
        ],
        root,
      ),
    ).toBe(0);
    expect(
      await main(
        [
          "scan",
          "--kind",
          "secrets",
          "--commits",
          base,
          "--commits-head",
          head,
          "--download-binaries",
          "--format",
          "json",
        ],
        root,
      ),
    ).toBe(1);
    expect(
      await main(
        [
          "scan",
          "--kind",
          "secrets",
          "--commits",
          head,
          "--commits-head",
          head,
          "--format",
          "json",
        ],
        root,
      ),
    ).toBe(0);
  });

  test("materializeStagedSnapshot captures index content, not the working tree", async () => {
    const root = project();
    initGit(root);
    commitFile(root, "a.ts", "export const a = 1;\n");
    writeFileSync(join(root, "secret.ts"), "const token = 'staged-secret';\n");
    mkdirSync(join(root, "dir"), { recursive: true });
    writeFileSync(join(root, "dir", "b.ts"), "export const b = 2;\n");
    git(root, "add", "secret.ts", "dir/b.ts");
    // Working-tree edit after staging must not leak into the snapshot.
    writeFileSync(join(root, "secret.ts"), "const token = 'clean';\n");
    const snapshot = await materializeStagedSnapshot(root);
    try {
      // Multiple NUL-separated entries from `git diff -z` are all captured.
      expect(snapshot.files).toEqual(["dir/b.ts", "secret.ts"]);
      expect(readFileSync(join(snapshot.dir, "dir", "b.ts"), "utf8")).toContain(
        "export const b = 2;",
      );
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

  test("materializeStagedSnapshot rejects a backslash-traversal staged path", async () => {
    const root = project();
    initGit(root);
    commitFile(root, "a.ts", "export const a = 1;\n");
    // On POSIX this is a single filename containing a backslash; the guard
    // treats `..\` segments as traversal for Windows checkouts.
    const name = "..\\evil.ts";
    writeFileSync(join(root, name), "export const evil = 1;\n");
    git(root, "add", "--", name);
    await expect(materializeStagedSnapshot(root)).rejects.toThrow(
      /Unsafe staged path/,
    );
  });

  test("--changed-head diffs against the pushed SHA, not HEAD", async () => {
    const root = project();
    initGit(root);
    commitFile(root, "a.ts", "export const a = 1;\n");
    const base = git(root, "rev-parse", "HEAD").trim();
    const branch = git(root, "rev-parse", "--abbrev-ref", "HEAD").trim();
    git(root, "checkout", "-q", "-b", "feature");
    commitFile(root, "b.ts", "export const b = 2;\n");
    const head = git(root, "rev-parse", "HEAD").trim();
    git(root, "checkout", "-q", branch);
    // HEAD (checked-out branch) has no changes vs base...
    await expect(resolveChangedFiles(root, base)).resolves.toEqual([]);
    // ...but the pushed feature SHA does.
    await expect(
      resolveChangedFiles(root, base, undefined, head),
    ).resolves.toEqual(["b.ts"]);
    // Empty diff when base and pushed head coincide: clean no-op scan.
    const code = await main(
      ["scan", "--kind", "secrets", "--changed", head, "--changed-head", head],
      root,
    );
    expect(code).toBe(0);
    const badHead = await main(
      [
        "scan",
        "--kind",
        "secrets",
        "--changed",
        base,
        "--changed-head",
        "0".repeat(40),
      ],
      root,
    );
    expect(badHead).toBe(1);
  });
});

describe("hook command (git-backed)", () => {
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

  test("hook install with a non-revet existing hook exits 1", async () => {
    const root = project();
    initGit(root);
    const dir = hooksDir(root);
    const path = join(dir, "pre-commit");
    writeFileSync(path, "#!/bin/sh\necho mine\n");
    chmodSync(path, 0o755);
    const code = await main(
      ["hook", "install", "--kind", "secrets", "--mode", "pre-commit"],
      root,
    );
    expect(code).toBe(1);
  });
});

describe("installHook / uninstallHook (git-backed)", () => {
  test("writes an executable hook and returns its path", () => {
    const root = project();
    initGit(root);
    const dir = hooksDir(root);
    const path = installHook(root, "secrets", "pre-commit");
    expect(path).toBe(join(dir, "pre-commit"));
    expect(existsSync(path)).toBe(true);
    const content = readFileSync(path, "utf8");
    expect(content).toContain("bun-revet-scanner scan --kind secrets");
    expect((statSync(path).mode & 0o111) !== 0).toBe(true);
  });

  test("refuses to overwrite a non-revet hook", () => {
    const root = project();
    initGit(root);
    const path = join(hooksDir(root), "pre-commit");
    writeFileSync(path, "#!/bin/sh\necho mine\n");
    chmodSync(path, 0o755);
    expect(() => installHook(root, "secrets", "pre-commit")).toThrow(/refus/i);
    expect(readFileSync(path, "utf8")).toContain("mine");
  });

  test("refuses a hook that merely mentions the tag (anchored header)", () => {
    const root = project();
    initGit(root);
    const path = join(hooksDir(root), "pre-commit");
    writeFileSync(path, "#!/bin/sh\necho '# revet-hook: secrets pre-commit'\n");
    chmodSync(path, 0o755);
    expect(() => installHook(root, "secrets", "pre-commit")).toThrow(/refus/i);
    expect(readFileSync(path, "utf8")).toContain("echo");
  });

  test("overwrites an existing revet-managed hook", () => {
    const root = project();
    initGit(root);
    const path = join(hooksDir(root), "pre-commit");
    writeFileSync(
      path,
      "#!/bin/sh\n# revet-hook: secrets pre-commit\necho old\n",
    );
    chmodSync(path, 0o755);
    expect(() => installHook(root, "secrets", "pre-commit")).not.toThrow();
    expect(readFileSync(path, "utf8")).toContain("bun-revet-scanner scan");
  });

  test("errors in a non-git directory before creating anything", () => {
    const root = project();
    expect(() => installHook(root, "secrets", "pre-commit")).toThrow(/git/i);
    expect(existsSync(join(root, ".git"))).toBe(false);
  });

  test("honors core.hooksPath via git rev-parse", () => {
    const root = project();
    initGit(root);
    const custom = join(root, "custom-hooks");
    git(root, "config", "core.hooksPath", custom);
    const path = installHook(root, "code", "pre-push");
    expect(path).toBe(join(custom, "pre-push"));
    expect(existsSync(path)).toBe(true);
    uninstallHook(root, "code", "pre-push");
    expect(existsSync(path)).toBe(false);
  });

  test("uninstallHook removes the revet-managed hook", () => {
    const root = project();
    initGit(root);
    const path = installHook(root, "code", "pre-push");
    expect(existsSync(path)).toBe(true);
    uninstallHook(root, "code", "pre-push");
    expect(existsSync(path)).toBe(false);
  });

  test("uninstallHook refuses to remove a non-revet hook", () => {
    const root = project();
    initGit(root);
    const path = join(hooksDir(root), "pre-push");
    writeFileSync(path, "#!/bin/sh\necho mine\n");
    expect(() => uninstallHook(root, "code", "pre-push")).toThrow(/refus/i);
    expect(existsSync(path)).toBe(true);
  });

  test("uninstallHook errors in a non-git directory before creating anything", () => {
    const root = project();
    expect(() => uninstallHook(root, "secrets", "pre-commit")).toThrow(/git/i);
    expect(existsSync(join(root, ".git"))).toBe(false);
  });
});

describe("init in a non-TTY spawned process", () => {
  test("piped stdin/stdout fails fast, names init, and writes nothing", async () => {
    const root = project();
    writeFileSync(join(root, "package.json"), '{"name":"fixture"}\n');
    const sentinel = "# keep me\n";
    writeFileSync(join(root, "revet-scanner.toml"), sentinel);
    const cliPath = join(import.meta.dir, "../src/cli.ts");
    const proc = Bun.spawn([process.execPath, cliPath, "init"], {
      cwd: root,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    proc.stdin.end();
    const [stderr, exitCode] = await Promise.all([
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(exitCode).not.toBe(0);
    expect(stderr).toContain("bun-revet-scanner init");
    expect(stderr).toContain("interactive terminal");
    expect(stderr).toContain("stdin");
    expect(stderr).toContain("stdout");
    expect(stderr).toContain("init --dry-run");
    expect(stderr).toContain("revet-scanner.toml");
    expect(readFileSync(join(root, "revet-scanner.toml"), "utf8")).toBe(
      sentinel,
    );
    expect(readdirSync(root).sort()).toEqual([
      "package.json",
      "revet-scanner.toml",
    ]);
  });
});

describe("generated pre-push script execution", () => {
  function stubbedRepo(fail: boolean): { root: string; log: string } {
    const root = project();
    initGit(root);
    const log = join(root, "scanner-args.log");
    const binDir = join(root, "node_modules", ".bin");
    mkdirSync(binDir, { recursive: true });
    const bin = join(binDir, "bun-revet-scanner");
    writeFileSync(
      bin,
      `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\n${fail ? "exit 1\n" : "exit 0\n"}`,
    );
    chmodSync(bin, 0o755);
    const scriptPath = join(hooksDir(root), "pre-push");
    writeFileSync(scriptPath, hookScript("secrets", "pre-push"));
    chmodSync(scriptPath, 0o755);
    return { root, log };
  }

  function runHook(root: string, input: string): number {
    try {
      execFileSync("sh", [join(root, ".git", "hooks", "pre-push")], {
        cwd: root,
        input,
        stdio: ["pipe", "pipe", "pipe"],
      });
      return 0;
    } catch (error) {
      return (error as { status?: number }).status ?? 1;
    }
  }

  const sha = (n: number) => String(n).repeat(40);

  test("scans every non-deletion ref with its local SHA, skipping deletions", () => {
    const { root, log } = stubbedRepo(false);
    const input =
      `refs/heads/one ${sha(1)} refs/heads/one ${sha(9)}\n` +
      `refs/heads/gone ${ZERO_SHA} refs/heads/gone ${sha(8)}\n` +
      `refs/heads/two ${sha(2)} refs/heads/two ${ZERO_SHA}\n`;
    const code = runHook(root, input);
    expect(code).toBe(0);
    const lines = readFileSync(log, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain(`--changed-head ${sha(1)}`);
    expect(lines[0]).toContain(`--changed ${sha(9)}`);
    // New branch (zero remote SHA): falls back upstream/full scan path is
    // exercised via run_scanner; with a local upstream merge-base the
    // changed-head argument still names the pushed SHA when a base exists,
    // otherwise the invocation carries no --changed.
    expect(lines[1]).toContain("scan --kind secrets");
    expect(lines[1]).not.toContain(sha(1));
  });

  test("fails fast: a failing scan for the first ref blocks the push", () => {
    const { root, log } = stubbedRepo(true);
    const input =
      `refs/heads/one ${sha(1)} refs/heads/one ${sha(9)}\n` +
      `refs/heads/two ${sha(2)} refs/heads/two ${sha(8)}\n`;
    const code = runHook(root, input);
    expect(code).toBe(1);
    const lines = readFileSync(log, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`--changed-head ${sha(1)}`);
  });
});
