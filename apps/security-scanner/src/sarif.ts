import type { CodeScanFinding, CodeSeverity } from "./code-adapter.ts";

const SARIF_LEVELS: Record<CodeSeverity, "error" | "warning" | "note"> = {
  malware: "error",
  critical: "error",
  high: "error",
  medium: "warning",
  low: "note",
  unknown: "note",
};

export function sarifResult(finding: CodeScanFinding): Record<string, unknown> {
  return {
    ruleId: finding.ruleId,
    level: SARIF_LEVELS[finding.severity ?? "unknown"],
    message: { text: finding.description },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: finding.file },
          ...(finding.line !== undefined
            ? {
                region: {
                  startLine: finding.line,
                  ...(finding.column !== undefined
                    ? { startColumn: finding.column }
                    : {}),
                  ...(finding.endLine !== undefined
                    ? { endLine: finding.endLine }
                    : {}),
                  ...(finding.endColumn !== undefined
                    ? { endColumn: finding.endColumn }
                    : {}),
                },
              }
            : {}),
        },
      },
    ],
  };
}

export function findingsToSarifResult(
  findings: CodeScanFinding[],
  tool: { name: string; version: string },
): Record<string, unknown> {
  return {
    version: "2.1.0",
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    runs: [
      {
        tool: {
          driver: {
            name: tool.name,
            version: tool.version,
            informationUri: `https://github.com/${tool.name}/${tool.name}`,
          },
        },
        results: findings.map(sarifResult),
      },
    ],
  };
}

export function buildMultiRunSarif(
  runs: Array<{
    tool: { name: string; version: string };
    findings: CodeScanFinding[];
  }>,
): Record<string, unknown> {
  return {
    version: "2.1.0",
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    runs: runs.map((run) => ({
      tool: {
        driver: {
          name: run.tool.name,
          version: run.tool.version,
          informationUri: `https://github.com/${run.tool.name}/${run.tool.name}`,
        },
      },
      results: run.findings.map(sarifResult),
    })),
  };
}
