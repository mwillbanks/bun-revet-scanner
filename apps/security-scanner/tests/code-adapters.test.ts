import { describe, expect, test } from "bun:test";
import { betterleaks } from "../src/code-adapters/betterleaks.ts";
import { opengrep } from "../src/code-adapters/opengrep.ts";
import type { CodeScanContext } from "../src/code-adapter.ts";

const SARIF = {
  version: "2.1.0",
  runs: [
    {
      tool: { driver: { name: "betterleaks", semanticVersion: "1.10.1" } },
      results: [
        {
          ruleId: "generic-api-key",
          message: { text: "Generic API key detected" },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: "src/foo.ts" },
                region: {
                  startLine: 12,
                  startColumn: 3,
                  endLine: 12,
                  endColumn: 40,
                },
              },
            },
          ],
        },
      ],
    },
  ],
};

function spawnWith(payload: unknown, exitCode = 0) {
  const calls: string[][] = [];
  return {
    calls,
    spawn: async (argv: string[]) => {
      calls.push(argv);
      return {
        stdout: typeof payload === "string" ? payload : JSON.stringify(payload),
        stderr: "",
        exitCode,
      };
    },
  };
}

const baseInput = { repoRoot: "/repo", signal: new AbortController().signal };

function ctx(spawn: CodeScanContext["spawn"]): CodeScanContext {
  return spawn ? { options: {}, spawn } : { options: {} };
}

describe("betterleaks adapter", () => {
  test("normalizes a SARIF result into a finding", async () => {
    const { spawn } = spawnWith(SARIF);
    const result = await betterleaks.scan(
      baseInput,
      ctx(spawn),
      baseInput.signal,
    );
    expect(result.complete).toBe(true);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      tool: "betterleaks",
      ruleId: "generic-api-key",
      file: "src/foo.ts",
      line: 12,
      column: 3,
      endLine: 12,
      endColumn: 40,
      description: "Generic API key detected",
    });
    expect(result.findings[0]?.severity).toBeDefined();
  });

  test("scans every commit in a range without shell interpolation", async () => {
    const { calls, spawn } = spawnWith(SARIF);
    await betterleaks.scan(
      {
        ...baseInput,
        commitRange: { base: "a".repeat(40), head: "b".repeat(40) },
      },
      ctx(spawn),
      baseInput.signal,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("git");
    expect(calls[0]).toContain(
      `--log-opts=${"a".repeat(40)}..${"b".repeat(40)}`,
    );
    expect(calls[0]).not.toContain("dir");
  });

  test("empty SARIF yields empty findings and complete", async () => {
    const { spawn } = spawnWith({ version: "2.1.0", runs: [{ results: [] }] });
    const result = await betterleaks.scan(
      baseInput,
      ctx(spawn),
      baseInput.signal,
    );
    expect(result.findings).toEqual([]);
    expect(result.complete).toBe(true);
  });

  test("throws when the binary is missing", async () => {
    const spawn = async () => {
      throw new Error("spawn betterleaks ENOENT");
    };
    await expect(
      betterleaks.scan(baseInput, ctx(spawn), baseInput.signal),
    ).rejects.toThrow(/betterleaks/i);
  });

  test("passes the changed-file list to the tool", async () => {
    const { calls, spawn } = spawnWith(SARIF);
    await betterleaks.scan(
      { ...baseInput, files: ["src/a.ts", "src/b.ts"] },
      ctx(spawn),
      baseInput.signal,
    );
    expect(calls.length).toBeGreaterThan(0);
    const joined = calls.map((c) => c.join(" ")).join("\n");
    expect(joined).toContain("src/a.ts");
    expect(joined).toContain("src/b.ts");
  });

  test("non-zero exit with valid SARIF still completes with findings", async () => {
    const { spawn } = spawnWith(SARIF, 1);
    const result = await betterleaks.scan(
      baseInput,
      ctx(spawn),
      baseInput.signal,
    );
    expect(result.complete).toBe(true);
    expect(result.findings).toHaveLength(1);
  });

  test("unparseable SARIF marks the scan incomplete", async () => {
    const { spawn } = spawnWith("not-json", 0);
    const result = await betterleaks.scan(
      baseInput,
      ctx(spawn),
      baseInput.signal,
    );
    expect(result.complete).toBe(false);
    expect(result.findings).toEqual([]);
  });
});

describe("opengrep adapter", () => {
  test("normalizes a SARIF result into a finding", async () => {
    const { spawn } = spawnWith(SARIF);
    const result = await opengrep.scan(baseInput, ctx(spawn), baseInput.signal);
    expect(result.complete).toBe(true);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      tool: "opengrep",
      ruleId: "generic-api-key",
      file: "src/foo.ts",
      line: 12,
      column: 3,
    });
  });

  test("passes the changed-file list as scan targets", async () => {
    const { calls, spawn } = spawnWith(SARIF);
    await opengrep.scan(
      { ...baseInput, files: ["src/a.ts", "src/b.ts"] },
      ctx(spawn),
      baseInput.signal,
    );
    const joined = calls.map((c) => c.join(" ")).join("\n");
    expect(joined).toContain("src/a.ts");
    expect(joined).toContain("src/b.ts");
  });

  test("throws when the binary is missing", async () => {
    const spawn = async () => {
      throw new Error("spawn opengrep ENOENT");
    };
    await expect(
      opengrep.scan(baseInput, ctx(spawn), baseInput.signal),
    ).rejects.toThrow(/opengrep/i);
  });

  test("unparseable SARIF marks the scan incomplete", async () => {
    const { spawn } = spawnWith("not-json", 0);
    const result = await opengrep.scan(baseInput, ctx(spawn), baseInput.signal);
    expect(result.complete).toBe(false);
    expect(result.findings).toEqual([]);
  });

  test("non-zero exit with valid SARIF is incomplete", async () => {
    const { spawn } = spawnWith(SARIF, 2);
    const result = await opengrep.scan(baseInput, ctx(spawn), baseInput.signal);
    expect(result.complete).toBe(false);
    expect(result.findings).toHaveLength(1);
  });

  test("non-SARIF JSON ({}) marks the scan incomplete", async () => {
    const { spawn } = spawnWith({}, 0);
    const result = await opengrep.scan(baseInput, ctx(spawn), baseInput.signal);
    expect(result.complete).toBe(false);
    expect(result.findings).toEqual([]);
  });

  test("wrong SARIF version marks the scan incomplete", async () => {
    const { spawn } = spawnWith({ version: "1.0.0", runs: [] }, 0);
    const result = await opengrep.scan(baseInput, ctx(spawn), baseInput.signal);
    expect(result.complete).toBe(false);
  });

  test("missing runs array marks the scan incomplete", async () => {
    const { spawn } = spawnWith({ version: "2.1.0" }, 0);
    const result = await opengrep.scan(baseInput, ctx(spawn), baseInput.signal);
    expect(result.complete).toBe(false);
  });
});

describe("SARIF normalization branches", () => {
  test("maps a SARIF level to severity, falls back to properties.severity, then default", async () => {
    const payload = {
      version: "2.1.0",
      runs: [
        {
          results: [
            {
              ruleId: "r1",
              level: "error",
              message: { text: "a" },
              locations: [
                { physicalLocation: { artifactLocation: { uri: "f.ts" } } },
              ],
            },
            {
              ruleId: "r2",
              properties: { severity: "critical" },
              message: { text: "b" },
              locations: [
                { physicalLocation: { artifactLocation: { uri: "f.ts" } } },
              ],
            },
            {
              ruleId: "r3",
              message: { text: "c" },
              locations: [
                { physicalLocation: { artifactLocation: { uri: "f.ts" } } },
              ],
            },
          ],
        },
      ],
    };
    const { spawn } = spawnWith(payload);
    const result = await opengrep.scan(baseInput, ctx(spawn), baseInput.signal);
    expect(result.findings[0]?.severity).toBe("high");
    expect(result.findings[1]?.severity).toBe("critical");
    expect(result.findings[2]?.severity).toBe("high");
  });

  test("flattens results from ALL SARIF runs, not just runs[0]", async () => {
    const payload = {
      version: "2.1.0",
      runs: [
        {
          results: [
            {
              ruleId: "r1",
              message: { text: "a" },
              locations: [
                { physicalLocation: { artifactLocation: { uri: "a.ts" } } },
              ],
            },
          ],
        },
        {
          results: [
            {
              ruleId: "r2",
              message: { text: "b" },
              locations: [
                { physicalLocation: { artifactLocation: { uri: "b.ts" } } },
              ],
            },
          ],
        },
        { results: [] },
        {},
      ],
    };
    const { spawn } = spawnWith(payload);
    const result = await betterleaks.scan(
      baseInput,
      ctx(spawn),
      baseInput.signal,
    );
    expect(result.complete).toBe(true);
    expect(result.findings.map((f) => f.ruleId)).toEqual(["r1", "r2"]);
  });

  test("non-SARIF JSON marks the betterleaks scan incomplete", async () => {
    const { spawn } = spawnWith({ hello: "world" }, 1);
    const result = await betterleaks.scan(
      baseInput,
      ctx(spawn),
      baseInput.signal,
    );
    expect(result.complete).toBe(false);
    expect(result.findings).toEqual([]);
  });

  test("normalizes region endLine/endColumn and url", async () => {
    const location = {
      physicalLocation: {
        artifactLocation: { uri: "f.ts" },
        region: { startLine: 1, startColumn: 2, endLine: 3, endColumn: 4 },
      },
    };
    const payload = {
      version: "2.1.0",
      runs: [
        {
          // Real SARIF: helpUri lives on driver rules, not on results.
          tool: {
            driver: {
              name: "betterleaks",
              rules: [
                { id: "r1", helpUri: "https://example.com/rule" },
                { id: "r2", helpUri: "https://example.com/rule2" },
              ],
            },
          },
          results: [
            {
              ruleId: "r1",
              message: { text: "d" },
              locations: [location],
            },
            {
              // ruleIndex fallback when ruleId does not match a rule id.
              ruleId: "alias",
              ruleIndex: 1,
              message: { text: "d2" },
              locations: [location],
            },
            {
              // Raw result.url still wins over the rule helpUri.
              ruleId: "r1",
              url: "https://example.com/raw",
              message: { text: "d3" },
              locations: [location],
            },
          ],
        },
      ],
    };
    const { spawn } = spawnWith(payload);
    const result = await betterleaks.scan(
      baseInput,
      ctx(spawn),
      baseInput.signal,
    );
    expect(result.findings[0]?.endLine).toBe(3);
    expect(result.findings[0]?.endColumn).toBe(4);
    expect(result.findings[0]?.url).toBe("https://example.com/rule");
    expect(result.findings[1]?.url).toBe("https://example.com/rule2");
    expect(result.findings[2]?.url).toBe("https://example.com/raw");
  });
});
