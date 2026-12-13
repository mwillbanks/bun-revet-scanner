import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { betterleaks } from "../src/code-adapters/betterleaks.ts";
import { opengrep } from "../src/code-adapters/opengrep.ts";
import { resolveChangedFiles } from "../src/code-scan.ts";

const roots: string[] = [];
function project(): string {
  const root = mkdtempSync(join(tmpdir(), "revet-code-scan-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function git(root: string, args: string[]): string {
  const proc = Bun.spawnSync(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0)
    throw new Error(`git ${args.join(" ")} failed: ${proc.stderr.toString()}`);
  return proc.stdout.toString();
}

function which(tool: string): string | null {
  return Bun.which(tool);
}

// Explicit skips (not early returns) when a real binary is absent, so CI
// reports these as skipped rather than passing without exercising the tool.
const hasBetterleaks = which("betterleaks") !== null;
const hasOpengrep = which("opengrep") !== null;

describe("code scanning integration", () => {
  (hasBetterleaks ? test : test.skip)(
    "betterleaks finds a planted secret in a fixture repo",
    async () => {
      const root = project();
      const fixtureToken = ["key-", "0123456789abcdef0123456789abcdef"].join(
        "",
      );
      writeFileSync(
        join(root, "config.ts"),
        `const mailgun = "${fixtureToken}";\n`,
      );
      const result = await betterleaks.scan(
        { repoRoot: root, signal: new AbortController().signal },
        { options: {} },
        new AbortController().signal,
      );
      expect(result.complete).toBe(true);
      expect(result.findings.length).toBeGreaterThan(0);
      expect(result.findings.some((f) => f.file.includes("config.ts"))).toBe(
        true,
      );
    },
  );

  (hasOpengrep ? test : test.skip)(
    "opengrep scans a fixture repo and returns a SARIF result",
    async () => {
      const root = project();
      writeFileSync(
        join(root, "app.ts"),
        `export function divide(a: number, b: number) { return a / b; }\n`,
      );
      const config = join(root, "rules.yml");
      writeFileSync(
        config,
        `rules:
  - id: fixture-division
    pattern: $A / $B
    message: Fixture division
    severity: WARNING
    languages: [typescript]
`,
      );
      const result = await opengrep.scan(
        { repoRoot: root, signal: new AbortController().signal },
        { options: { config } },
        new AbortController().signal,
      );
      expect(result.complete).toBe(true);
      expect(result.sarif).toHaveProperty("version", "2.1.0");
      expect(
        result.findings.some((finding) =>
          finding.ruleId.endsWith("fixture-division"),
        ),
      ).toBe(true);
    },
  );

  test("resolveChangedFiles reports files changed since the base", async () => {
    const root = project();
    git(root, ["init"]);
    git(root, ["config", "user.email", "test@example.com"]);
    git(root, ["config", "user.name", "Test"]);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");
    git(root, ["add", "."]);
    git(root, ["commit", "-m", "base"]);
    writeFileSync(join(root, "src", "b.ts"), "export const b = 2;\n");
    writeFileSync(join(root, "src", "a.ts"), "export const a = 3;\n");
    git(root, ["add", "."]);
    git(root, ["commit", "-m", "change"]);
    const files = await resolveChangedFiles(root, "HEAD~1");
    expect(files).toContain("src/b.ts");
    expect(files).toContain("src/a.ts");
  });
});
