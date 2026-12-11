import { describe, expect, test } from "bun:test";
import type { CodeScanFinding, CodeSeverity } from "../src/code-adapter.ts";
import { buildMultiRunSarif, findingsToSarifResult } from "../src/sarif.ts";

const finding = (
  overrides: Omit<Partial<CodeScanFinding>, "severity"> & {
    severity?: CodeSeverity | undefined;
  } = {},
): CodeScanFinding => {
  const { severity, ...rest } = overrides;
  const hasSeverity = Object.hasOwn(overrides, "severity");
  const base: CodeScanFinding = {
    tool: "betterleaks",
    ruleId: "betterleaks:generic-api-key",
    file: "src/foo.ts",
    line: 12,
    column: 3,
    endLine: 12,
    endColumn: 40,
    description: "Generic API key detected",
    ...rest,
  };
  if (hasSeverity) {
    if (severity === undefined) delete base.severity;
    else base.severity = severity;
  } else {
    base.severity = "high";
  }
  return base;
};

describe("findingsToSarifResult", () => {
  test("builds a SARIF 2.1.0 document with tool metadata and one result per finding", () => {
    const sarif = findingsToSarifResult([finding()], {
      name: "betterleaks",
      version: "8.24.3",
    }) as Record<string, any>;
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.$schema).toContain("sarif-2.1.0");
    expect(sarif.runs).toHaveLength(1);
    const run = sarif.runs[0];
    expect(run.tool.driver.name).toBe("betterleaks");
    expect(run.tool.driver.version).toBe("8.24.3");
    expect(run.tool.driver.informationUri).toBe(
      "https://github.com/betterleaks/betterleaks",
    );
    expect(run.results).toHaveLength(1);
    const result = run.results[0];
    expect(result.ruleId).toBe("betterleaks:generic-api-key");
    expect(result.level).toBe("error");
    expect(result.message.text).toBe("Generic API key detected");
    expect(result.locations[0].physicalLocation.artifactLocation.uri).toBe(
      "src/foo.ts",
    );
    expect(result.locations[0].physicalLocation.region.startLine).toBe(12);
    expect(result.locations[0].physicalLocation.region.startColumn).toBe(3);
    expect(result.locations[0].physicalLocation.region.endLine).toBe(12);
    expect(result.locations[0].physicalLocation.region.endColumn).toBe(40);
  });

  test("maps severities to SARIF levels", () => {
    const cases: Array<[CodeScanFinding["severity"], string]> = [
      ["malware", "error"],
      ["critical", "error"],
      ["high", "error"],
      ["medium", "warning"],
      ["low", "note"],
      ["unknown", "note"],
      [undefined, "note"],
    ];
    for (const [severity, level] of cases) {
      const sarif = findingsToSarifResult([finding({ severity })], {
        name: "betterleaks",
        version: "8.24.3",
      }) as Record<string, any>;
      expect(sarif.runs[0].results[0].level).toBe(level);
    }
  });

  test("rule defaultConfiguration.level is the highest severity among its findings", () => {
    const sarif = findingsToSarifResult(
      [
        finding({ severity: "low", ruleId: "rule-mixed" }),
        finding({ severity: "high", ruleId: "rule-mixed" }),
        finding({ severity: "medium", ruleId: "rule-medium" }),
        finding({ severity: "low", ruleId: "rule-note" }),
        finding({ severity: "unknown", ruleId: "rule-note" }),
      ],
      { name: "betterleaks", version: "8.24.3" },
    ) as Record<string, any>;
    expect(sarif.runs[0].tool.driver.rules).toEqual([
      {
        id: "rule-mixed",
        defaultConfiguration: { level: "error" },
      },
      {
        id: "rule-medium",
        defaultConfiguration: { level: "warning" },
      },
      {
        id: "rule-note",
        defaultConfiguration: { level: "note" },
      },
    ]);
  });

  test("includes url as an issue reference when present", () => {
    const sarif = findingsToSarifResult(
      [finding({ url: "https://example.com/rule/1" })],
      { name: "betterleaks", version: "8.24.3" },
    ) as Record<string, any>;
    expect(sarif.runs[0].results[0].ruleId).toBe("betterleaks:generic-api-key");
    expect(sarif.runs[0].results[0].message.text).toBe(
      "Generic API key detected",
    );
    const rules = sarif.runs[0].tool.driver.rules;
    expect(rules).toEqual([
      {
        id: "betterleaks:generic-api-key",
        helpUri: "https://example.com/rule/1",
        defaultConfiguration: { level: "error" },
      },
    ]);
  });

  test("finding without url emits no helpUri on its rule", () => {
    const sarif = findingsToSarifResult([finding()], {
      name: "betterleaks",
      version: "8.24.3",
    }) as Record<string, any>;
    expect(sarif.runs[0].tool.driver.rules).toEqual([
      {
        id: "betterleaks:generic-api-key",
        defaultConfiguration: { level: "error" },
      },
    ]);
  });

  test("rule dedup: no-url finding first, later url still sets helpUri", () => {
    const sarif = findingsToSarifResult(
      [finding(), finding({ url: "https://example.com/rule/1" })],
      { name: "betterleaks", version: "8.24.3" },
    ) as Record<string, any>;
    expect(sarif.runs[0].tool.driver.rules).toEqual([
      {
        id: "betterleaks:generic-api-key",
        helpUri: "https://example.com/rule/1",
        defaultConfiguration: { level: "error" },
      },
    ]);
    expect(sarif.runs[0].results).toHaveLength(2);
  });

  test("rule dedup: url first, later no-url finding preserves helpUri", () => {
    const sarif = findingsToSarifResult(
      [finding({ url: "https://example.com/rule/1" }), finding()],
      { name: "betterleaks", version: "8.24.3" },
    ) as Record<string, any>;
    expect(sarif.runs[0].tool.driver.rules).toEqual([
      {
        id: "betterleaks:generic-api-key",
        helpUri: "https://example.com/rule/1",
        defaultConfiguration: { level: "error" },
      },
    ]);
  });

  test("rule dedup: conflicting urls keep the first non-empty url", () => {
    const sarif = findingsToSarifResult(
      [
        finding({ url: "https://example.com/first" }),
        finding({ url: "https://example.com/second" }),
      ],
      { name: "betterleaks", version: "8.24.3" },
    ) as Record<string, any>;
    expect(sarif.runs[0].tool.driver.rules).toEqual([
      {
        id: "betterleaks:generic-api-key",
        helpUri: "https://example.com/first",
        defaultConfiguration: { level: "error" },
      },
    ]);
  });

  test("omits a fabricated informationUri for tools without a known home page", () => {
    const deps = findingsToSarifResult([finding()], {
      name: "deps",
      version: "1.0.0",
    }) as Record<string, any>;
    expect(deps.runs[0].tool.driver).not.toHaveProperty("informationUri");
    const custom = buildMultiRunSarif([
      { tool: { name: "custom-tool", version: "1.0.0" }, findings: [] },
    ]) as Record<string, any>;
    expect(custom.runs[0].tool.driver).not.toHaveProperty("informationUri");
    const opengrep = buildMultiRunSarif([
      { tool: { name: "opengrep", version: "1.0.0" }, findings: [] },
    ]) as Record<string, any>;
    expect(opengrep.runs[0].tool.driver.informationUri).toBe(
      "https://github.com/opengrep/opengrep",
    );
    // Inherited object properties must not be treated as known tools.
    for (const name of ["__proto__", "constructor", "toString"]) {
      const inherited = findingsToSarifResult([finding()], {
        name,
        version: "1.0.0",
      }) as Record<string, any>;
      expect(inherited.runs[0].tool.driver).not.toHaveProperty(
        "informationUri",
      );
    }
  });

  test("findingsToSarifResult is a single-run buildMultiRunSarif", () => {
    const findings = [finding(), finding({ url: "https://example.com/r/1" })];
    const tool = { name: "betterleaks", version: "8.24.3" };
    expect(findingsToSarifResult(findings, tool)).toEqual(
      buildMultiRunSarif([{ tool, findings }]),
    );
  });

  test("empty findings produce an empty results array", () => {
    const sarif = findingsToSarifResult([], {
      name: "betterleaks",
      version: "8.24.3",
    }) as Record<string, any>;
    expect(sarif.runs[0].results).toEqual([]);
  });
});

describe("buildMultiRunSarif rule dedup", () => {
  test("throws on zero runs instead of emitting invalid SARIF", () => {
    expect(() => buildMultiRunSarif([])).toThrow("at least one run");
  });

  test("no-url then url in a run still sets helpUri", () => {
    const sarif = buildMultiRunSarif([
      {
        tool: { name: "betterleaks", version: "8.24.3" },
        findings: [finding(), finding({ url: "https://example.com/rule/1" })],
      },
    ]) as Record<string, any>;
    expect(sarif.runs[0].tool.driver.rules).toEqual([
      {
        id: "betterleaks:generic-api-key",
        helpUri: "https://example.com/rule/1",
        defaultConfiguration: { level: "error" },
      },
    ]);
  });

  test("url then no-url in a run preserves helpUri", () => {
    const sarif = buildMultiRunSarif([
      {
        tool: { name: "betterleaks", version: "8.24.3" },
        findings: [finding({ url: "https://example.com/rule/1" }), finding()],
      },
    ]) as Record<string, any>;
    expect(sarif.runs[0].tool.driver.rules).toEqual([
      {
        id: "betterleaks:generic-api-key",
        helpUri: "https://example.com/rule/1",
        defaultConfiguration: { level: "error" },
      },
    ]);
  });
});
