import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hookScript, installHook, uninstallHook } from "../src/hook.ts";

const roots: string[] = [];
function project(): string {
  const root = mkdtempSync(join(tmpdir(), "revet-hook-"));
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

describe("hookScript", () => {
  test("pre-commit script passes staged files to scan", () => {
    const script = hookScript("secrets", "pre-commit");
    expect(script).toContain("bun-revet-scanner scan --kind secrets");
    expect(script).toContain("git diff --cached --name-only");
    expect(script).toContain("--files");
  });

  test("pre-push script runs scan with --changed against the push base", () => {
    const script = hookScript("code", "pre-push");
    expect(script).toContain("bun-revet-scanner scan --kind code");
    expect(script).toContain("--changed");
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
    expect((require("node:fs").statSync(path).mode & 0o111) !== 0).toBe(true);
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
});
