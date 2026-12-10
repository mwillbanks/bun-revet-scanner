import { describe, expect, test } from "bun:test";
import {
  formatOutput,
  resolveChangedFiles,
  scanCode,
} from "../src/code-scan.ts";
import { parseConfig } from "../src/config.ts";
import type { CodeScanResult } from "../src/code-adapter.ts";
import type { ScannerConfig } from "../src/config.ts";

const finding = (
  overrides: Partial<{
    ruleId: string;
    severity: "malware" | "critical" | "high" | "medium" | "low" | "unknown";
    file: string;
    line: number;
  }> = {},
) => ({
  tool: "betterleaks",
  ruleId: "generic-api-key",
  severity: "high" as const,
  file: "src/foo.ts",
  line: 12,
  description: "Generic API key detected",
  ...overrides,
});

function makeConfig(overrides: Record<string, unknown> = {}): ScannerConfig {
  return parseConfig({
    secret_scanning: {
      policy: {
        mode: "fallback-tree",
        quorum_min: 1,
        fatal_severities: ["malware", "critical", "high"],
        warn_severities: ["medium", "low"],
        tree: [
          {
            id: "primary",
            adapters: ["betterleaks"],
            require: "all",
            on_failure: "fallback_to:secondary",
          },
          {
            id: "secondary",
            adapters: ["kingfisher"],
            require: "all",
            on_failure: "apply_fail_mode",
          },
        ],
      },
      adapters: {
        betterleaks: {
          enabled: true,
          timeout_ms: 1000,
          batch_size: 100,
          retries: 0,
        },
        kingfisher: {
          enabled: true,
          timeout_ms: 1000,
          batch_size: 100,
          retries: 0,
        },
        trufflehog: { enabled: false },
      },
      ...overrides,
    },
  });
}

describe("resolveChangedFiles", () => {
  test("uses merge-base semantics and excludes deleted files", async () => {
    const calls: string[][] = [];
    const git = async (args: string[]) => {
      calls.push(args);
      return "src/a.ts\nsrc/b.ts\n";
    };
    const files = await resolveChangedFiles("/repo", "main", git);
    expect(files).toEqual(["src/a.ts", "src/b.ts"]);
    const joined = calls.map((c) => c.join(" ")).join("\n");
    expect(joined).toContain("main...HEAD");
    expect(joined).toContain("--diff-filter=d");
  });

  test("returns an empty list when nothing changed", async () => {
    const git = async () => "";
    expect(await resolveChangedFiles("/repo", "main", git)).toEqual([]);
  });
});

describe("scanCode", () => {
  test("fallback-tree: secondary runs when the primary stage fails", async () => {
    const calls: string[] = [];
    const config = makeConfig();
    const result = await scanCode(
      "secrets",
      {
        repoRoot: "/repo",
        signal: new AbortController().signal,
      },
      config,
      {
        loadAdapter: async (name) => {
          calls.push(name);
          return {
            scan: async () => {
              if (name === "betterleaks")
                return { findings: [], sarif: {}, complete: false };
              return {
                findings: [finding()],
                sarif: {},
                complete: true,
              };
            },
          };
        },
      },
    );
    expect(calls).toContain("betterleaks");
    expect(calls).toContain("kingfisher");
    expect(result.complete).toBe(true);
    expect(result.findings).toHaveLength(1);
    expect(result.failOnFindings).toBe(true);
  });

  test("all-required: fails when any enabled adapter fails", async () => {
    const config = parseConfig({
      secret_scanning: {
        policy: {
          mode: "all-required",
          fatal_severities: ["high"],
          warn_severities: ["medium"],
          tree: [
            {
              id: "primary",
              adapters: ["betterleaks"],
              require: "all",
              on_failure: "apply_fail_mode",
            },
          ],
        },
        adapters: {
          betterleaks: { enabled: true },
          kingfisher: { enabled: true },
        },
      },
    });
    const result = await scanCode(
      "secrets",
      {
        repoRoot: "/repo",
        signal: new AbortController().signal,
      },
      config,
      {
        loadAdapter: async (name) => ({
          scan: async () => ({
            findings: [],
            sarif: {},
            complete: name === "betterleaks",
          }),
        }),
      },
    );
    expect(result.complete).toBe(false);
  });

  test("quorum: succeeds when at least quorum_min adapters succeed", async () => {
    const config = parseConfig({
      secret_scanning: {
        policy: {
          mode: "quorum",
          quorum_min: 2,
          fatal_severities: ["high"],
          warn_severities: ["medium"],
          tree: [
            {
              id: "primary",
              adapters: ["betterleaks"],
              require: "all",
              on_failure: "apply_fail_mode",
            },
          ],
        },
        adapters: {
          betterleaks: { enabled: true },
          kingfisher: { enabled: true },
          trufflehog: { enabled: true },
        },
      },
    });
    const result = await scanCode(
      "secrets",
      {
        repoRoot: "/repo",
        signal: new AbortController().signal,
      },
      config,
      {
        loadAdapter: async (name) => ({
          scan: async () => ({
            findings: [],
            sarif: {},
            complete: name !== "trufflehog",
          }),
        }),
      },
    );
    expect(result.complete).toBe(true);
  });

  test("any: succeeds when at least one adapter succeeds", async () => {
    const config = parseConfig({
      secret_scanning: {
        policy: {
          mode: "any",
          fatal_severities: ["high"],
          warn_severities: ["medium"],
          tree: [
            {
              id: "primary",
              adapters: ["betterleaks"],
              require: "all",
              on_failure: "apply_fail_mode",
            },
          ],
        },
        adapters: {
          betterleaks: { enabled: true },
          kingfisher: { enabled: true },
        },
      },
    });
    const result = await scanCode(
      "secrets",
      {
        repoRoot: "/repo",
        signal: new AbortController().signal,
      },
      config,
      {
        loadAdapter: async () => ({
          scan: async () => ({ findings: [], sarif: {}, complete: false }),
        }),
      },
    );
    // all adapters fail => not satisfied
    expect(result.complete).toBe(false);
  });

  test("failOnFindings is true for fatal-severity findings only", async () => {
    const config = parseConfig({
      secret_scanning: {
        policy: {
          fatal_severities: ["critical"],
          warn_severities: ["medium"],
          tree: [
            {
              id: "primary",
              adapters: ["betterleaks"],
              require: "all",
              on_failure: "apply_fail_mode",
            },
          ],
        },
      },
    });
    const result = await scanCode(
      "secrets",
      {
        repoRoot: "/repo",
        signal: new AbortController().signal,
      },
      config,
      {
        loadAdapter: async () => ({
          scan: async () => ({
            findings: [finding({ severity: "medium" })],
            sarif: {},
            complete: true,
          }),
        }),
      },
    );
    expect(result.complete).toBe(true);
    expect(result.failOnFindings).toBe(false);
  });
});

describe("formatOutput", () => {
  const baseResult: CodeScanResult = {
    findings: [
      {
        tool: "betterleaks",
        ruleId: "generic-api-key",
        severity: "high",
        file: "src/foo.ts",
        line: 12,
        description: "Generic API key detected",
      },
    ],
    sarif: { version: "2.1.0", runs: [] },
    complete: true,
  };

  test("agent/CI context: SARIF goes to stdout", () => {
    for (const ctx of [
      { kind: "secrets", isAgent: true, isCI: false, interactive: false },
      { kind: "secrets", isAgent: false, isCI: true, interactive: false },
    ]) {
      const out = formatOutput(baseResult, ctx as any, "sarif");
      expect(out.sarifOutput).toBe("stdout");
      expect(out.text).toContain("betterleaks");
    }
  });

  test("interactive context: SARIF goes to a path", () => {
    const out = formatOutput(
      baseResult,
      {
        kind: "secrets",
        isAgent: false,
        isCI: false,
        interactive: true,
      } as any,
      "sarif",
    );
    expect(out.sarifOutput).not.toBe("stdout");
    expect(out.sarifOutput).toContain(".revet/sarif/secrets-");
    expect(out.text).toContain("1 finding");
  });

  test("explicit --output forces a path", () => {
    const out = formatOutput(
      baseResult,
      {
        kind: "secrets",
        isAgent: false,
        isCI: false,
        interactive: true,
        output: "/tmp/out.sarif",
      } as any,
      "sarif",
    );
    expect(out.sarifOutput).toBe("/tmp/out.sarif");
  });

  test("json format emits a summary line per finding", () => {
    const out = formatOutput(
      baseResult,
      {
        kind: "secrets",
        isAgent: true,
        isCI: false,
        interactive: false,
      } as any,
      "json",
    );
    expect(out.text).toContain("generic-api-key");
    expect(out.text).toContain("src/foo.ts");
    expect(out.sarifOutput).toBe("stdout");
  });

  test("both format emits SARIF plus a JSON summary", () => {
    const out = formatOutput(
      baseResult,
      {
        kind: "secrets",
        isAgent: true,
        isCI: false,
        interactive: false,
      } as any,
      "both",
    );
    expect(out.sarifOutput).toBe("stdout");
    expect(out.text).toContain("generic-api-key");
  });
});
