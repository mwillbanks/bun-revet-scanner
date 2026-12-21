import { posix } from "node:path";
import { describe, expect, jest, test } from "bun:test";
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

  test("diffs against an explicit head ref when given", async () => {
    const calls: string[][] = [];
    const git = async (args: string[]) => {
      calls.push(args);
      return "src/b.ts\n";
    };
    expect(
      await resolveChangedFiles("/repo", "base", git, "feature-sha"),
    ).toEqual(["src/b.ts"]);
    expect(calls[0]!.join(" ")).toContain("base...feature-sha");
  });
});

describe("scanCode", () => {
  test("throws a configuration error when no adapters are enabled for the kind", async () => {
    // parseConfig rejects a policy tree referencing disabled adapters, so
    // build the all-disabled state by mutating a parsed default config —
    // the state programmatic callers (e.g. hooks) could still construct.
    const config = parseConfig({});
    for (const adapter of Object.values(config.secret_scanning.adapters)) {
      if (!Array.isArray(adapter)) adapter.enabled = false;
    }
    await expect(
      scanCode(
        "secrets",
        { repoRoot: "/repo", signal: new AbortController().signal },
        config,
      ),
    ).rejects.toThrow("No enabled secrets adapters in configuration");
  });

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
        loadAdapter: async (name) => ({
          scan: async () => ({
            findings: [],
            sarif: {},
            complete: name === "betterleaks",
          }),
        }),
      },
    );
    expect(result.complete).toBe(true);
  });

  test("any: fails when every adapter fails (all-fail case)", async () => {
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

  test("adapter load failure is a failed runner, fallback still runs", async () => {
    const result = await scanCode(
      "secrets",
      { repoRoot: "/repo", signal: new AbortController().signal },
      makeConfig(),
      {
        loadAdapter: async (name) => {
          if (name === "betterleaks")
            throw new Error("Unknown secrets scan adapter: betterleaks");
          return {
            scan: async () => ({
              findings: [finding()],
              sarif: {},
              complete: true,
            }),
          };
        },
      },
    );
    expect(result.complete).toBe(true);
    expect(result.findings).toHaveLength(1);
  });

  test("adapter load failure alone does not reject the scan", async () => {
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
        adapters: { betterleaks: { enabled: true } },
      },
    });
    const result = await scanCode(
      "secrets",
      { repoRoot: "/repo", signal: new AbortController().signal },
      config,
      {
        loadAdapter: async () => {
          throw new Error("boom load");
        },
      },
    );
    expect(result.complete).toBe(false);
    expect(result.findings).toEqual([]);
    expect(result.diagnostics).toEqual(["betterleaks: failed to load adapter"]);
    expect(JSON.stringify(result)).not.toContain("boom load");
  });

  test("limits Betterleaks exceptions to the configured key, path and rule", async () => {
    const ignores = ["page_token", "Idempotency-Key"].map((match_key) => ({
      rule_id: "generic-api-key",
      path: "fixtures/**",
      match_key,
      reason: "Reviewed example metadata",
    }));
    const config = parseConfig({ secret_scanning: { ignores } });
    const sample = "synthetic-value";
    const location = (
      context: string | undefined,
      line: number,
      file = "fixtures/example.json",
      ruleId = "generic-api-key",
    ) => ({
      ruleId,
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: file },
            region: { startLine: line, snippet: { text: sample } },
            contextRegion: { snippet: { text: context } },
          },
        },
      ],
    });
    const json = '{"page_token": "' + sample + '"';
    const results = [
      location(json, 1),
      location("https://example.invalid/?page_token=" + sample, 2),
      location("Idempotency-Key: " + sample, 3),
      location(json + ', "api_key": "' + sample + '"', 4),
      location("?private_page_token=" + sample, 5),
      location(undefined, 6),
      location(json, 7, "src/source.json"),
      location(json, 8, undefined, "provider-key"),
      location("X-Idempotency-Key: " + sample, 9),
      location("?page_token=unrelated", 10),
      location(
        '{"next":"https://example.invalid/?page_token=' + sample + '"',
        11,
      ),
      location("  Idempotency-Key: " + sample, 12),
    ];
    const result = await scanCode(
      "secrets",
      {
        repoRoot: "/repo",
        signal: new AbortController().signal,
        spawn: async (argv) => {
          expect(argv).toContain("--match-context=-128C,+0C");
          // Betterleaks prefixes directory findings with the requested target.
          for (const result of results) {
            const artifact =
              result.locations[0]!.physicalLocation.artifactLocation;
            artifact.uri = posix.join(argv.at(-1)!, artifact.uri);
          }
          return {
            stdout: JSON.stringify({ version: "2.1.0", runs: [{ results }] }),
            stderr: "",
            exitCode: 1,
          };
        },
      },
      config,
    );
    expect(result.complete).toBe(true);
    expect(result.suppressedFindings.map((item) => item.line)).toEqual([
      1, 2, 3, 11, 12,
    ]);
    expect(result.findings.map((item) => item.line)).toEqual([
      4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(result.failOnFindings).toBe(true);
    expect(JSON.stringify(result)).not.toContain(sample);
  });

  test("rejects unscoped or malformed key exceptions", () => {
    const ignore = {
      rule_id: "generic-api-key",
      match_key: "page_token",
      path: "fixtures/**",
      reason: "Examples",
    };
    for (const change of [
      { rule_id: undefined },
      { path: undefined },
      { match_key: ".*" },
    ]) {
      expect(() =>
        parseConfig({
          secret_scanning: { ignores: [{ ...ignore, ...change }] },
        }),
      ).toThrow(/match_key/);
    }
    expect(() => parseConfig({ code_scanning: { ignores: [ignore] } })).toThrow(
      /match_key/,
    );
  });

  test("hard timeout settles even when adapter ignores the signal", async () => {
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
        adapters: { betterleaks: { enabled: true, timeout_ms: 20 } },
      },
    });
    jest.useFakeTimers();
    try {
      const started = Promise.withResolvers<void>();
      const pending = scanCode(
        "secrets",
        { repoRoot: "/repo", signal: new AbortController().signal },
        config,
        {
          loadAdapter: async () => ({
            scan: () => {
              started.resolve();
              return new Promise<never>(() => {});
            },
          }),
        },
      );
      await started.promise;
      jest.advanceTimersByTime(20);
      const result = await pending;
      expect(result.complete).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
      const output = formatOutput(
        result,
        { kind: "secrets", isAgent: true, isCI: false, interactive: false },
        "sarif",
      );
      expect(output.text).toContain("Incomplete scan");
      expect(output.text).not.toContain("no findings");
      expect(JSON.parse(output.json).diagnostics).toEqual([
        "betterleaks: scan timed out after 20ms",
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  test("caller signal cancellation is relayed to the adapter", async () => {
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
        adapters: { betterleaks: { enabled: true, timeout_ms: 5000 } },
      },
    });
    const caller = new AbortController();
    let adapterSignal: AbortSignal | undefined;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const pending = scanCode(
      "secrets",
      { repoRoot: "/repo", signal: caller.signal },
      config,
      {
        loadAdapter: async () => ({
          scan: (_input: any, _ctx: any, signal: AbortSignal) => {
            adapterSignal = signal;
            markStarted();
            return new Promise<never>((_resolve, reject) => {
              signal.addEventListener(
                "abort",
                () => reject(new Error("adapter aborted")),
                { once: true },
              );
            });
          },
        }),
      },
    );
    await started;
    expect(adapterSignal).toBeDefined();
    caller.abort();
    const result = await pending;
    expect(result.complete).toBe(false);
    expect(adapterSignal!.aborted).toBe(true);
  });

  test("custom adapter options are passed into the scan context", async () => {
    const config = parseConfig({
      secret_scanning: {
        policy: {
          mode: "any",
          fatal_severities: ["high"],
          warn_severities: ["medium"],
          tree: [
            {
              id: "primary",
              adapters: ["myadapter"],
              require: "all",
              on_failure: "apply_fail_mode",
            },
          ],
        },
        adapters: {
          betterleaks: { enabled: false },
          kingfisher: { enabled: false },
          trufflehog: { enabled: false },
          custom: [
            {
              name: "myadapter",
              module: "./my-adapter.ts",
              enabled: true,
              options: { threshold: 3, label: "x" },
            },
          ],
        },
      },
    });
    let seenOptions: unknown;
    const result = await scanCode(
      "secrets",
      { repoRoot: "/repo", signal: new AbortController().signal },
      config,
      {
        loadAdapter: async () => ({
          scan: async (_input: any, ctx: any) => {
            seenOptions = ctx.options;
            return { findings: [], sarif: {}, complete: true };
          },
        }),
      },
    );
    expect(result.complete).toBe(true);
    expect(seenOptions).toEqual({ threshold: 3, label: "x" });
  });

  test("dedupe merges url/description from a later duplicate at same location", async () => {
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
        adapters: { betterleaks: { enabled: true } },
      },
    });
    const first = {
      tool: "betterleaks",
      ruleId: "generic-api-key",
      severity: "high" as const,
      file: "src/foo.ts",
      line: 12,
      column: 3,
      description: "",
    };
    const second = {
      ...first,
      description: "Generic API key detected",
      url: "https://example.com/rule/1",
    };
    const result = await scanCode(
      "secrets",
      { repoRoot: "/repo", signal: new AbortController().signal },
      config,
      {
        loadAdapter: async () => ({
          scan: async () => ({
            findings: [first, second],
            sarif: {},
            complete: true,
          }),
        }),
      },
    );
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      description: "Generic API key detected",
      url: "https://example.com/rule/1",
    });
    // The deduped findings also feed SARIF rules via buildMultiRunSarif
    // per-adapter runs (raw findings there), so check that path too.
    const sarif = result.sarif as Record<string, any>;
    expect(sarif.runs[0].tool.driver.rules).toEqual([
      {
        defaultConfiguration: { level: "error" },
        id: "generic-api-key",
        helpUri: "https://example.com/rule/1",
      },
    ]);
  });

  test("dedupe keeps first non-empty url/description on conflict", async () => {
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
        adapters: { betterleaks: { enabled: true } },
      },
    });
    const base = {
      tool: "betterleaks",
      ruleId: "generic-api-key",
      severity: "high" as const,
      file: "src/foo.ts",
      line: 12,
      description: "first",
      url: "https://example.com/first",
    };
    const result = await scanCode(
      "secrets",
      { repoRoot: "/repo", signal: new AbortController().signal },
      config,
      {
        loadAdapter: async () => ({
          scan: async () => ({
            findings: [
              base,
              {
                ...base,
                description: "second",
                url: "https://example.com/second",
              },
            ],
            sarif: {},
            complete: true,
          }),
        }),
      },
    );
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      description: "first",
      url: "https://example.com/first",
    });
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

  test("json format emits a valid JSON document with findings and metadata", () => {
    const out = formatOutput(
      { ...baseResult, failOnFindings: true },
      {
        kind: "secrets",
        isAgent: true,
        isCI: false,
        interactive: false,
      } as any,
      "json",
    );
    const parsed = JSON.parse(out.json);
    expect(out.json).toBe(
      JSON.stringify(
        {
          kind: "secrets",
          complete: true,
          failOnFindings: true,
          findings: baseResult.findings,
          suppressedFindings: [],
          suppressedCount: 0,
          excludedFiles: [],
          tools: ["betterleaks"],
        },
        null,
        2,
      ),
    );
    expect(parsed.kind).toBe("secrets");
    expect(parsed.findings).toEqual(baseResult.findings);
    expect(parsed.complete).toBe(true);
    expect(parsed.failOnFindings).toBe(true);
    expect(parsed.tools).toEqual(["betterleaks"]);
    expect(out.sarifOutput).toBe("stdout");
  });

  test("json format with no findings still emits valid JSON", () => {
    const out = formatOutput(
      { findings: [], sarif: {}, complete: true },
      {
        kind: "secrets",
        isAgent: true,
        isCI: false,
        interactive: false,
      } as any,
      "json",
    );
    expect(JSON.parse(out.json)).toEqual({
      kind: "secrets",
      complete: true,
      failOnFindings: false,
      findings: [],
      suppressedFindings: [],
      suppressedCount: 0,
      excludedFiles: [],
      tools: [],
    });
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
    expect(JSON.parse(out.json).findings).toEqual(baseResult.findings);
  });
});
