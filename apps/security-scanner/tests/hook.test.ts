import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hookScript, installHook, uninstallHook } from "../src/hook.ts";

const roots: string[] = [];

function git(root: string, ...args: string[]): void {
  execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
}

function project(): string {
  const root = mkdtempSync(join(tmpdir(), "revet-hook-"));
  roots.push(root);
  git(root, "init", "-q");
  return root;
}

function plainProject(): string {
  const root = mkdtempSync(join(tmpdir(), "revet-hook-plain-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function gitDir(root: string): string {
  const dir = join(root, ".git", "hooks");
  mkdirSync(dir, { recursive: true });
  return dir;
}

const ZERO_SHA = "0000000000000000000000000000000000000000";

describe("hookScript", () => {
  test("pre-commit script scans staged content via the project-local launcher", () => {
    const script = hookScript("secrets", "pre-commit");
    expect(script).toContain("--staged");
    expect(script).toContain("bun run bun-revet-scanner scan --kind secrets");
    expect(script).toContain('bin="$repo/node_modules/.bin/bun-revet-scanner"');
    expect(script).not.toContain("exec bun-revet-scanner");
    expect(script).not.toContain("--files");
  });

  test("pre-push script derives its base from stdin push refs", () => {
    const script = hookScript("code", "pre-push");
    expect(script).toContain("bun run bun-revet-scanner scan --kind code");
    expect(script).toContain("--changed");
    expect(script).toContain("read -r localref localsha remoteref remotesha");
    expect(script).toContain(ZERO_SHA);
    expect(script).toContain('base="$remotesha"');
    // Falls back to upstream, then to a full scan.
    expect(script).toContain("@{upstream}");
    expect(script).toContain("bun-revet-scanner scan --kind code\n");
  });

  test("generated scripts are POSIX sh with the exact revet header line", () => {
    for (const mode of ["pre-commit", "pre-push"] as const) {
      const script = hookScript("secrets", mode);
      expect(script.startsWith("#!/bin/sh\n")).toBe(true);
      expect(script.split("\n")[1]).toBe(`# revet-hook: secrets ${mode}`);
    }
  });
});

describe("installHook", () => {
  test("writes an executable hook and returns its path", () => {
    const root = project();
    const hooksDir = gitDir(root);
    const path = installHook(root, "secrets", "pre-commit");
    expect(path).toBe(join(hooksDir, "pre-commit"));
    expect(existsSync(path)).toBe(true);
    const content = readFileSync(path, "utf8");
    expect(content).toContain("bun-revet-scanner scan --kind secrets");
    expect((statSync(path).mode & 0o111) !== 0).toBe(true);
  });

  test("refuses to overwrite a non-revet hook", () => {
    const root = project();
    const hooksDir = gitDir(root);
    const path = join(hooksDir, "pre-commit");
    writeFileSync(path, "#!/bin/sh\necho mine\n");
    chmodSync(path, 0o755);
    expect(() => installHook(root, "secrets", "pre-commit")).toThrow(/refus/i);
    expect(readFileSync(path, "utf8")).toContain("mine");
  });

  test("refuses a hook that merely mentions the tag (anchored header)", () => {
    const root = project();
    const path = join(gitDir(root), "pre-commit");
    writeFileSync(path, "#!/bin/sh\necho '# revet-hook: secrets pre-commit'\n");
    chmodSync(path, 0o755);
    expect(() => installHook(root, "secrets", "pre-commit")).toThrow(/refus/i);
    expect(readFileSync(path, "utf8")).toContain("echo");
  });

  test("overwrites an existing revet-managed hook", () => {
    const root = project();
    const hooksDir = gitDir(root);
    const path = join(hooksDir, "pre-commit");
    writeFileSync(
      path,
      "#!/bin/sh\n# revet-hook: secrets pre-commit\necho old\n",
    );
    chmodSync(path, 0o755);
    expect(() => installHook(root, "secrets", "pre-commit")).not.toThrow();
    expect(readFileSync(path, "utf8")).toContain("bun-revet-scanner scan");
  });

  test("errors in a non-git directory before creating anything", () => {
    const root = plainProject();
    expect(() => installHook(root, "secrets", "pre-commit")).toThrow(/git/i);
    expect(existsSync(join(root, ".git"))).toBe(false);
  });

  test("honors core.hooksPath via git rev-parse", () => {
    const root = project();
    const custom = join(root, "custom-hooks");
    git(root, "config", "core.hooksPath", custom);
    const path = installHook(root, "code", "pre-push");
    expect(path).toBe(join(custom, "pre-push"));
    expect(existsSync(path)).toBe(true);
    uninstallHook(root, "code", "pre-push");
    expect(existsSync(path)).toBe(false);
  });
});

describe("uninstallHook", () => {
  test("removes the revet-managed hook", () => {
    const root = project();
    const path = installHook(root, "code", "pre-push");
    expect(existsSync(path)).toBe(true);
    uninstallHook(root, "code", "pre-push");
    expect(existsSync(path)).toBe(false);
  });

  test("refuses to remove a non-revet hook", () => {
    const root = project();
    const path = join(gitDir(root), "pre-push");
    writeFileSync(path, "#!/bin/sh\necho mine\n");
    expect(() => uninstallHook(root, "code", "pre-push")).toThrow(/refus/i);
    expect(existsSync(path)).toBe(true);
  });

  test("errors in a non-git directory before creating anything", () => {
    const root = plainProject();
    expect(() => uninstallHook(root, "secrets", "pre-commit")).toThrow(/git/i);
    expect(existsSync(join(root, ".git"))).toBe(false);
  });
});
