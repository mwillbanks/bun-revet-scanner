import { describe, expect, test } from "bun:test";
import type { BatchResult, Finding, WorkerRequest } from "../src/adapter.ts";
import { formatOutput, scanCode, scanDeps } from "../src/code-scan.ts";
import {
  MAX_VERIFICATION_WORKERS,
  MAX_WORKERS,
  parseConfig,
  resolveDefaultWorkers,
} from "../src/config.ts";
import {
  filterDependencyIgnores,
  scanPackages,
  type Clock,
} from "../src/coordinator.ts";
import type { BatchRunner } from "../src/runner.ts";
import {
  filterCodeFindings,
  isPathExcluded,
  pathMatchesGlob,
} from "../src/ignores.ts";

const pkg = {
  name: "lodash",
  version: "4.17.21",
  tarball: "https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz",
};

class VirtualClock implements Clock {
  value = 10000;
  scheduled = new Map<number, { at: number; callback: () => void }>();
  sequence = 0;
  now = () => this.value;
  schedule = (callback: () => void, milliseconds: number) => {
    const id = ++this.sequence;
    this.scheduled.set(id, { at: this.value + milliseconds, callback });
    return () => {
      this.scheduled.delete(id);
    };
  };
  advance(milliseconds: number) {
    this.value += milliseconds;
    const due = [...this.scheduled].filter(
      ([, timer]) => timer.at <= this.value,
    );
    for (const [id, timer] of due) {
      this.scheduled.delete(id);
      timer.callback();
    }
  }
}

function harness(
  behavior: (
    request: Omit<WorkerRequest, "id">,
    signal: AbortSignal,
  ) => Promise<BatchResult>,
) {
  const clock = new VirtualClock();
  const calls: string[] = [];
  const diagnostics: string[] = [];
  const runner: BatchRunner = {
    run: async (request, signal) => {
      calls.push(request.provider);
      return behavior(request, signal);
    },
    close: () => {},
  };
  return {
    clock,
    calls,
    diagnostics,
    runner,
    options: {
      clock,
      runner,
      cache: null,
      verify: async () => true,
      diagnostic: (message: string) => diagnostics.push(message),
    },
  };
}

const findingFor = (overrides: Partial<Finding> = {}): Finding => ({
  id: "GHSA-r5fr-rjxr-66jc",
  package: pkg,
  description: "Prototype pollution",
  severity: "high",
  level: "fatal",
  ...overrides,
});

describe("dependency ignore configuration", () => {
  test("parses structured ignores and defaults to none", () => {
    expect(parseConfig().dependency_ignores).toEqual([]);
    const config = parseConfig({
      dependency_ignores: [
        {
          package: "lodash",
          id: "GHSA-r5fr-rjxr-66jc",
          reason: "Replaced by lodash-es; removal tracked in cleanup ticket.",
        },
        { package: "left-pad", reason: "Vendored; no network surface." },
      ],
    });
    expect(config.dependency_ignores).toEqual([
      {
        package: "lodash",
        id: "GHSA-r5fr-rjxr-66jc",
        reason: "Replaced by lodash-es; removal tracked in cleanup ticket.",
      },
      { package: "left-pad", reason: "Vendored; no network surface." },
    ]);
  });

  test("rejects ignores without a human reason, package, or with unknown keys", () => {
    for (const entry of [
      { package: "lodash", id: "GHSA-x" },
      { package: "lodash", id: "GHSA-x", reason: "" },
      { package: "lodash", id: "GHSA-x", reason: "   " },
      { id: "GHSA-x", reason: "no package" },
      { package: "", reason: "empty package" },
      { package: "lodash", reason: "ok", bogus: true },
      { package: "lodash", reason: "ok", version: 1 },
    ])
      expect(() => parseConfig({ dependency_ignores: [entry] })).toThrow();
    expect(() => parseConfig({ dependency_ignores: "lodash" })).toThrow();
  });
});

describe("secret and code ignore configuration", () => {
  test("parses exclude_paths and finding ignores per kind", () => {
    const config = parseConfig({
      secret_scanning: {
        exclude_paths: ["**/tests/**", "**/*.test.ts"],
        ignores: [
          {
            rule_id: "generic-api-key",
            path: "src/fixtures/**",
            reason: "Documented fake credential in fixtures.",
          },
        ],
      },
      code_scanning: {
        exclude_paths: ["**/generated/**"],
        ignores: [
          {
            path: "legacy/**",
            reason: "Legacy tree is deleted in the migration.",
          },
        ],
      },
    });
    expect(config.secret_scanning.exclude_paths).toEqual([
      "**/tests/**",
      "**/*.test.ts",
    ]);
    expect(config.secret_scanning.ignores[0]?.reason).toContain("fake");
    expect(config.code_scanning.exclude_paths).toEqual(["**/generated/**"]);
    expect(parseConfig().secret_scanning.ignores).toEqual([]);
    expect(parseConfig().code_scanning.exclude_paths).toEqual([]);
  });

  test("finding ignores require a reason and at least one selector", () => {
    for (const kind of ["secret_scanning", "code_scanning"] as const) {
      for (const entry of [
        { rule_id: "x" },
        { rule_id: "x", reason: "" },
        { reason: "selector-less blanket ignore" },
        { path: "a.ts", reason: "ok", unknown: 1 },
        { rule_id: 1, reason: "numeric rule" },
      ])
        expect(() => parseConfig({ [kind]: { ignores: [entry] } })).toThrow();
      expect(() => parseConfig({ [kind]: { exclude_paths: [""] } })).toThrow();
      expect(() => parseConfig({ [kind]: { unknown: true } })).toThrow();
    }
  });
});

describe("timeout and worker limits", () => {
  test("worker defaults derive from host parallelism (injected values)", () => {
    expect(resolveDefaultWorkers(7)).toBe(7);
    expect(resolveDefaultWorkers(1)).toBe(1);
    expect(resolveDefaultWorkers(0)).toBe(1);
    expect(resolveDefaultWorkers(Number.NaN)).toBe(1);
    expect(resolveDefaultWorkers(9999, MAX_WORKERS)).toBe(MAX_WORKERS);
    expect(resolveDefaultWorkers(9999)).toBe(MAX_VERIFICATION_WORKERS);
    const config = parseConfig();
    expect(config.global_timeout_ms).toBe(5000);
    expect(config.verification_timeout_ms).toBe(60000);
    expect(config.verification_workers).toBe(resolveDefaultWorkers());
    expect(config.max_workers).toBe(
      resolveDefaultWorkers(undefined, MAX_WORKERS),
    );
  });

  test("accepts minutes-scale timeouts and wider worker pools", () => {
    const config = parseConfig({
      global_timeout_ms: 600000,
      max_workers: 64,
      verification_timeout_ms: 300000,
      verification_workers: 128,
      adapters: {
        socket: { timeout_ms: 120000 },
        osv: { timeout_ms: 600000 },
      },
      secret_scanning: {
        adapters: { betterleaks: { timeout_ms: 600000 } },
      },
      code_scanning: { adapters: { opengrep: { timeout_ms: 600000 } } },
    });
    expect(config.global_timeout_ms).toBe(600000);
    expect(config.adapters.socket.timeout_ms).toBe(120000);
  });

  test("rejects values beyond the documented maxima", () => {
    for (const value of [
      { global_timeout_ms: 600001 },
      { max_workers: 65 },
      { verification_timeout_ms: 600001 },
      { verification_workers: 129 },
      { verification_workers: 0 },
      { adapters: { socket: { timeout_ms: 600001 } } },
      {
        secret_scanning: { adapters: { betterleaks: { timeout_ms: 600001 } } },
      },
    ])
      expect(() => parseConfig(value)).toThrow();
  });
});

describe("dependency ignore filtering", () => {
  test("matches by package and id alias, package-only, and version constraint", () => {
    const config = parseConfig({
      dependency_ignores: [
        {
          package: "lodash",
          id: "CVE-2020-8203",
          reason: "Alias of the accepted GHSA.",
        },
        { package: "other", version: ">=1.0.0 <2.0.0", reason: "Range." },
      ],
    });
    const aliased = findingFor({ aliases: ["CVE-2020-8203"] });
    const kept = findingFor({
      id: "GHSA-other",
      package: { name: "other", version: "2.5.0" },
    });
    const result = filterDependencyIgnores(
      [aliased, kept],
      config.dependency_ignores,
    );
    expect(result.findings).toEqual([kept]);
    expect(result.suppressed).toHaveLength(1);
    expect(result.suppressed[0]?.reason).toContain("Alias");

    const packageOnly = filterDependencyIgnores(
      [findingFor()],
      parseConfig({
        dependency_ignores: [{ package: "lodash", reason: "all accepted" }],
      }).dependency_ignores,
    );
    expect(packageOnly.findings).toEqual([]);
    expect(packageOnly.suppressed).toHaveLength(1);
  });

  test("invalid semver ranges stay exact-only instead of matching every version", () => {
    for (const version of ["foo", "latest", "not-a-range", ">=foo"]) {
      const result = filterDependencyIgnores(
        [findingFor()],
        parseConfig({
          dependency_ignores: [
            { package: "lodash", version, reason: "Not a range." },
          ],
        }).dependency_ignores,
      );
      expect(result.findings).toHaveLength(1);
      expect(result.suppressed).toEqual([]);
    }
    for (const version of ["*", ">=0.0.0", "^4.0.0", "4.x"]) {
      const result = filterDependencyIgnores(
        [findingFor()],
        parseConfig({
          dependency_ignores: [
            { package: "lodash", version, reason: "Range." },
          ],
        }).dependency_ignores,
      );
      expect(result.suppressed).toHaveLength(1);
    }
    const exactWord = filterDependencyIgnores(
      [
        findingFor({
          package: { name: "lodash", version: "latest" },
        }),
      ],
      parseConfig({
        dependency_ignores: [
          { package: "lodash", version: "latest", reason: "Exact." },
        ],
      }).dependency_ignores,
    );
    expect(exactWord.suppressed).toHaveLength(1);
  });

  test("scanPackages filters before severity decisions and reports suppressed findings", async () => {
    const h = harness(async () => ({
      findings: [findingFor()],
      complete: true,
    }));
    const suppressed: unknown[] = [];
    const config = parseConfig({
      fail_mode: "closed",
      dependency_ignores: [
        {
          package: "lodash",
          id: "GHSA-r5fr-rjxr-66jc",
          reason: "Accepted risk; removal tracked.",
        },
      ],
    });
    const advisories = await scanPackages([pkg], config, {
      ...h.options,
      onSuppressedFindings: (items) => suppressed.push(...items),
    });
    expect(advisories).toEqual([]);
    expect(suppressed).toHaveLength(1);
    expect(
      h.diagnostics.some((message) => message.includes("suppressed 1")),
    ).toBe(true);
  });

  test("scanDeps surfaces suppressed findings and excludes them from SARIF", async () => {
    const h = harness(async () => ({
      findings: [findingFor()],
      complete: true,
    }));
    const config = parseConfig({
      fail_mode: "closed",
      dependency_ignores: [
        {
          package: "lodash",
          id: "ghsa-r5fr-rjxr-66jc",
          reason: "Accepted risk; removal tracked.",
        },
      ],
    });
    const result = await scanDeps({ packages: [pkg] }, config, h.options);
    expect(result.findings).toEqual([]);
    expect(result.failOnFindings).toBe(false);
    expect(result.complete).toBe(true);
    expect(result.suppressedFindings).toHaveLength(1);
    expect(result.suppressedFindings?.[0]).toMatchObject({
      tool: "deps",
      ruleId: "GHSA-r5fr-rjxr-66jc",
      reason: "Accepted risk; removal tracked.",
    });
    const sarif = result.sarif as {
      runs: Array<{ results: unknown[] }>;
    };
    expect(sarif.runs[0]?.results).toEqual([]);
  });
});

describe("verification budget", () => {
  test("verification slower than the provider deadline does not starve providers", async () => {
    const h = harness(async () => ({ findings: [], complete: true }));
    const gate = Promise.withResolvers<boolean>();
    const verified = Promise.withResolvers<void>();
    const result = scanPackages([pkg], parseConfig({ fail_mode: "closed" }), {
      ...h.options,
      verify: async () => {
        verified.resolve();
        return gate.promise;
      },
    });
    await verified.promise;
    // Past the old 5s global cap, well within the 60s verification budget.
    h.clock.advance(30000);
    gate.resolve(true);
    expect(await result).toEqual([]);
    expect(h.calls).toEqual(["socket"]);
  });

  test("global provider deadline aborts a hanging provider", async () => {
    const gate = Promise.withResolvers<BatchResult>();
    const entered = Promise.withResolvers<void>();
    const h = harness(async (request) => {
      if (request.provider === "socket") {
        entered.resolve();
        return gate.promise;
      }
      return { findings: [], complete: true };
    });
    const result = scanPackages(
      [pkg],
      parseConfig({
        fail_mode: "closed",
        adapters: { socket: { timeout_ms: 600000 } },
      }),
      h.options,
    );
    await entered.promise;
    h.clock.advance(5000);
    expect(await result).toMatchObject([{ level: "fatal" }]);
    gate.resolve({ findings: [], complete: true });
  });

  test("verification timeout still bounds verification and leaves providers uncovered", async () => {
    const h = harness(async () => ({ findings: [], complete: true }));
    const gate = Promise.withResolvers<boolean>();
    const result = scanPackages(
      [pkg],
      parseConfig({ fail_mode: "closed", verification_timeout_ms: 5000 }),
      { ...h.options, verify: () => gate.promise },
    );
    h.clock.advance(5000);
    expect(await result).toMatchObject([
      {
        level: "fatal",
        description: expect.stringContaining("coverage"),
      },
    ]);
    expect(h.calls).toEqual([]);
    gate.resolve(true);
  });
});

describe("code and secret ignore filtering", () => {
  const codeFinding = (file: string, ruleId = "generic-api-key") => ({
    tool: "betterleaks",
    ruleId,
    severity: "high" as const,
    file,
    description: "finding",
  });

  function loader(
    findings: ReturnType<typeof codeFinding>[],
    seen?: string[][],
  ) {
    return async () => ({
      scan: async (input: { files?: string[] }) => {
        seen?.push(input.files ?? []);
        return { findings, sarif: {}, complete: true };
      },
    });
  }

  test("exclude_paths and finding ignores filter findings, SARIF, and fatal decisions", async () => {
    const config = parseConfig({
      secret_scanning: {
        exclude_paths: ["**/*.test.ts"],
        ignores: [
          {
            rule_id: "generic-api-key",
            path: "src/fixtures/**",
            reason: "Fake fixture credential.",
          },
          { rule_id: "other-rule", reason: "Rule disabled project-wide." },
        ],
      },
    });
    const result = await scanCode(
      "secrets",
      { repoRoot: "/repo", signal: new AbortController().signal },
      config,
      {
        loadAdapter: loader([
          codeFinding("src/a.test.ts"),
          codeFinding("src/fixtures/key.ts"),
          codeFinding("src/real.ts", "other-rule"),
          codeFinding("src/real.ts"),
        ]),
      },
    );
    expect(result.findings.map((f) => f.file)).toEqual(["src/real.ts"]);
    expect(result.failOnFindings).toBe(true);
    const reasons = (result.suppressedFindings ?? []).map((f) => f.reason);
    expect(reasons).toHaveLength(3);
    expect(reasons.some((r) => r.includes("Fake fixture"))).toBe(true);
    const sarif = result.sarif as {
      runs: Array<{ results: Array<{ ruleId: string }> }>;
    };
    expect(sarif.runs[0]?.results).toHaveLength(1);
  });

  test("ignoring every fatal finding clears failOnFindings", async () => {
    const config = parseConfig({
      code_scanning: {
        ignores: [
          {
            rule_id: "ts-console",
            path: "src/legacy/**",
            reason: "Legacy single-file demo.",
          },
        ],
      },
    });
    const result = await scanCode(
      "code",
      { repoRoot: "/repo", signal: new AbortController().signal },
      config,
      {
        loadAdapter: async () => ({
          scan: async () => ({
            findings: [
              {
                tool: "opengrep",
                ruleId: "ts-console",
                severity: "high" as const,
                file: "src/legacy/demo.ts",
                description: "console",
              },
            ],
            sarif: {},
            complete: true,
          }),
        }),
      },
    );
    expect(result.findings).toEqual([]);
    expect(result.failOnFindings).toBe(false);
    expect(result.suppressedFindings).toHaveLength(1);
  });

  test("excluded input files are not passed to adapters", async () => {
    const seen: string[][] = [];
    const config = parseConfig({
      secret_scanning: { exclude_paths: ["**/tests/**"] },
    });
    const result = await scanCode(
      "secrets",
      {
        repoRoot: "/repo",
        files: ["src/a.ts", "tests/a.test.ts"],
        signal: new AbortController().signal,
      },
      config,
      { loadAdapter: loader([codeFinding("src/a.ts")], seen) },
    );
    expect(seen).toEqual([["src/a.ts"]]);
    expect(result.excludedFiles).toEqual(["tests/a.test.ts"]);
  });

  test("slash-less globs match basenames and path-only ignores exclude inputs", async () => {
    const filtered = filterCodeFindings(
      [codeFinding("src/deep/a.test.ts")],
      ["*.test.ts"],
      [],
    );
    expect(filtered.findings).toEqual([]);
    expect(filtered.suppressed[0]?.reason).toContain("exclude_paths");
    const ignores = [{ path: "legacy/**", reason: "Legacy tree." }];
    expect(isPathExcluded("legacy/a.ts", [], ignores)).toBe(true);
    expect(isPathExcluded("src/a.ts", [], ignores)).toBe(false);

    const seen: string[][] = [];
    const config = parseConfig({
      secret_scanning: { ignores },
    });
    await scanCode(
      "secrets",
      {
        repoRoot: "/repo",
        files: ["src/a.ts", "legacy/a.ts"],
        signal: new AbortController().signal,
      },
      config,
      { loadAdapter: loader([codeFinding("src/a.ts")], seen) },
    );
    expect(seen).toEqual([["src/a.ts"]]);
  });

  test("slash-less Bun.Glob patterns match basenames at any depth", () => {
    // Regression guard for the basename-via-pattern-construction rule:
    // a slash-less pattern must match nested and top-level files, while
    // a slashed pattern must stay anchored.
    expect(pathMatchesGlob("*.test.ts", "a/b/c.test.ts")).toBe(true);
    expect(pathMatchesGlob("*.test.ts", "c.test.ts")).toBe(true);
    expect(pathMatchesGlob("*.test.ts", "a/b/c.ts")).toBe(false);
    expect(pathMatchesGlob("src/*.test.ts", "a/src/c.test.ts")).toBe(false);
    expect(pathMatchesGlob("src/*.test.ts", "src/c.test.ts")).toBe(true);
    expect(pathMatchesGlob("**/*.test.ts", "a/b/c.test.ts")).toBe(true);
  });

  test("excluding every input file completes without running adapters", async () => {
    let ran = false;
    const config = parseConfig({
      secret_scanning: { exclude_paths: ["**/*.test.ts"] },
    });
    const result = await scanCode(
      "secrets",
      {
        repoRoot: "/repo",
        files: ["src/a.test.ts"],
        signal: new AbortController().signal,
      },
      config,
      {
        loadAdapter: async () => ({
          scan: async () => {
            ran = true;
            return {
              findings: [codeFinding("src/a.test.ts")],
              sarif: {},
              complete: true,
            };
          },
        }),
      },
    );
    expect(ran).toBe(false);
    expect(result.complete).toBe(true);
    expect(result.findings).toEqual([]);
    expect(result.excludedFiles).toEqual(["src/a.test.ts"]);
  });

  test("JSON output reports the suppressed count and reasons", () => {
    const out = formatOutput(
      {
        findings: [],
        sarif: {},
        complete: true,
        suppressedFindings: [
          { ...codeFinding("src/a.ts"), reason: "Accepted." },
        ],
      },
      { kind: "secrets", isAgent: true, isCI: false, interactive: false },
      "json",
    );
    const parsed = JSON.parse(out.json);
    expect(parsed.suppressedCount).toBe(1);
    expect(parsed.suppressedFindings[0].reason).toBe("Accepted.");
  });
});
