import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { loadCodeAdapter } from "../src/code-adapters/index.ts";
import type { CodeScanContext } from "../src/code-adapter.ts";

const input = { repoRoot: "/repo", signal: new AbortController().signal };
const sarif = JSON.stringify({
  version: "2.1.0",
  runs: [
    {
      tool: { driver: { name: "scanner" } },
      results: [
        {
          ruleId: "secret",
          level: "error",
          message: { text: "Finding" },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: "src/a.ts" },
                region: { startLine: 4 },
              },
            },
          ],
        },
      ],
    },
  ],
});

function mockSpawn(stdout = sarif, exitCode = 0) {
  const calls: string[][] = [];
  const spawn: NonNullable<CodeScanContext["spawn"]> = async (argv) => {
    calls.push(argv);
    return { stdout, stderr: "", exitCode };
  };
  return { calls, spawn };
}

describe("alternative built-in scanners", () => {
  test.each([
    [
      "kingfisher",
      "secrets",
      [
        "scan",
        "--git-history",
        "none",
        "--no-validate",
        "--no-update-check",
        "--redact",
        "--format",
        "sarif",
      ],
    ],
    [
      "trufflehog",
      "secrets",
      ["filesystem", "--sarif", "--no-verification", "--fail-on-scan-errors"],
    ],
    [
      "semgrep",
      "code",
      [
        "scan",
        "--sarif",
        "--no-error",
        "--metrics",
        "off",
        "--config",
        "p/security-audit",
      ],
    ],
    [
      "bearer",
      "code",
      [
        "scan",
        "--format",
        "sarif",
        "--disable-version-check",
        "--exit-code",
        "0",
      ],
    ],
  ] as const)(
    "runs %s on selected files and converts SARIF",
    async (name, kind, flags) => {
      const { calls, spawn } = mockSpawn();
      const adapter = await loadCodeAdapter(name, kind);
      const result = await adapter.scan(
        { ...input, files: ["src/a.ts"] },
        { options: {}, spawn },
        input.signal,
      );
      expect(calls).toHaveLength(1);
      for (const flag of flags) expect(calls[0]).toContain(flag);
      expect(calls[0]).toContain("src/a.ts");
      expect(result.complete).toBe(true);
      expect(result.findings[0]).toMatchObject({
        tool: name,
        ruleId: "secret",
        file: "src/a.ts",
        line: 4,
      });
    },
  );

  test.each([
    ["kingfisher", "secrets"],
    ["trufflehog", "secrets"],
    ["semgrep", "code"],
    ["bearer", "code"],
  ] as const)(
    "%s reports invalid output and scan errors as incomplete",
    async (name, kind) => {
      const adapter = await loadCodeAdapter(name, kind);
      const invalid = await adapter.scan(
        input,
        {
          options: {},
          spawn: mockSpawn("not sarif").spawn,
        },
        input.signal,
      );
      expect(invalid.complete).toBe(false);
      const failed = await adapter.scan(
        input,
        {
          options: {},
          spawn: mockSpawn(sarif, 2).spawn,
        },
        input.signal,
      );
      expect(failed.complete).toBe(false);
      expect(failed.findings).toHaveLength(1);
    },
  );

  test("Kingfisher findings exit is complete, but scan errors are not", async () => {
    const adapter = await loadCodeAdapter("kingfisher", "secrets");
    const found = await adapter.scan(
      input,
      { options: {}, spawn: mockSpawn(sarif, 200).spawn },
      input.signal,
    );
    expect(found.complete).toBe(true);
    expect(found.findings).toHaveLength(1);
    const error = await adapter.scan(
      input,
      { options: {}, spawn: mockSpawn(sarif, 1).spawn },
      input.signal,
    );
    expect(error.complete).toBe(false);
  });

  test("Bearer scans every selected file and combines findings", async () => {
    const { calls, spawn } = mockSpawn();
    const adapter = await loadCodeAdapter("bearer", "code");
    const result = await adapter.scan(
      { ...input, files: ["src/a.ts", "src/b.ts"] },
      { options: {}, spawn },
      input.signal,
    );
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("src/a.ts");
    expect(calls[1]).toContain("src/b.ts");
    expect(result.findings).toHaveLength(2);
    expect((result.sarif as { runs: unknown[] }).runs).toHaveLength(2);
  });

  test("Bearer bounds parallel file scans and preserves target order", async () => {
    let active = 0;
    let peak = 0;
    const spawn: NonNullable<CodeScanContext["spawn"]> = async (argv) => {
      active++;
      peak = Math.max(peak, active);
      const target = argv.at(-1)!;
      await Promise.resolve();
      active--;
      return {
        stdout: sarif.replace('"Finding"', JSON.stringify(target)),
        stderr: "",
        exitCode: 0,
      };
    };
    const adapter = await loadCodeAdapter("bearer", "code");
    const files = Array.from(
      { length: 9 },
      (_, index) => `src/file-${index}.ts`,
    );
    const result = await adapter.scan(
      { ...input, files },
      { options: {}, spawn },
      input.signal,
    );
    expect(peak).toBe(4);
    expect(result.complete).toBe(true);
    expect(result.findings.map((finding) => finding.description)).toEqual(
      files,
    );
  });

  test("Codex Security scans selected paths, exports SARIF, and removes private results", async () => {
    const calls: string[][] = [];
    let outputDir = "";
    const spawn: NonNullable<CodeScanContext["spawn"]> = async (argv) => {
      calls.push(argv);
      if (argv[1] === "scan") {
        outputDir = argv[argv.indexOf("--output-dir") + 1]!;
        expect(existsSync(outputDir)).toBe(true);
        return { stdout: "{}", stderr: "", exitCode: 0 };
      }
      return { stdout: sarif, stderr: "", exitCode: 0 };
    };
    const adapter = await loadCodeAdapter("codex-security", "code");
    const result = await adapter.scan(
      { ...input, files: ["src/a.ts", "src/b.ts"] },
      { options: {}, spawn },
      input.signal,
    );
    expect(calls.map((call) => call[1])).toEqual(["scan", "export"]);
    expect(calls[0]).toContain("--headless");
    expect(calls[0]?.filter((arg) => arg === "--path")).toHaveLength(2);
    expect(calls[1]).toContain("--output");
    expect(calls[1]).toContain("-");
    expect(result.complete).toBe(true);
    expect(result.findings[0]?.tool).toBe("codex-security");
    expect(existsSync(outputDir)).toBe(false);
  });

  test("Codex Security fails closed and cleans results when its scan fails", async () => {
    let outputDir = "";
    const spawn: NonNullable<CodeScanContext["spawn"]> = async (argv) => {
      outputDir = argv[argv.indexOf("--output-dir") + 1]!;
      return { stdout: "", stderr: "private failure", exitCode: 2 };
    };
    const adapter = await loadCodeAdapter("codex-security", "code");
    const result = await adapter.scan(
      input,
      { options: {}, spawn },
      input.signal,
    );
    expect(result.complete).toBe(false);
    expect(result.findings).toEqual([]);
    expect(existsSync(outputDir)).toBe(false);
  });
});
