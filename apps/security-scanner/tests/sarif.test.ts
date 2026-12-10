import { describe, expect, test } from "bun:test";
import type { CodeScanFinding, CodeSeverity } from "../src/code-adapter.ts";
import { findingsToSarifResult } from "../src/sarif.ts";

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
    expect(run.tool.driver.informationUri).toBeDefined();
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
      },
    ]);
  });

  test("finding without url emits no helpUri on its rule", () => {
    const sarif = findingsToSarifResult([finding()], {
      name: "betterleaks",
      version: "8.24.3",
    }) as Record<string, any>;
    expect(sarif.runs[0].tool.driver.rules).toEqual([
      { id: "betterleaks:generic-api-key" },
    ]);
  });

  test("empty findings produce an empty results array", () => {
    const sarif = findingsToSarifResult([], {
      name: "betterleaks",
      version: "8.24.3",
    }) as Record<string, any>;
    expect(sarif.runs[0].results).toEqual([]);
  });
});
