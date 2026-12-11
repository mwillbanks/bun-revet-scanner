import type { CodeScanFinding, CodeSeverity } from "./code-adapter.ts";

export const SARIF_LEVELS: Record<CodeSeverity, "error" | "warning" | "note"> =
  {
    malware: "error",
    critical: "error",
    high: "error",
    medium: "warning",
    low: "note",
    unknown: "note",
  };

const LEVEL_RANK: Record<"error" | "warning" | "note", number> = {
  note: 0,
  warning: 1,
  error: 2,
};

// Only tools with a real, known home page get an informationUri; never
// fabricate one from the tool name (e.g. deps has no such repository).
const INFORMATION_URIS: Record<string, string> = {
  betterleaks: "https://github.com/betterleaks/betterleaks",
  opengrep: "https://github.com/opengrep/opengrep",
};

function sarifResult(finding: CodeScanFinding): Record<string, unknown> {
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

function rulesFor(findings: CodeScanFinding[]): Array<Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>();
  for (const finding of findings) {
    const level = SARIF_LEVELS[finding.severity ?? "unknown"];
    const existing = byId.get(finding.ruleId);
    if (!existing) {
      byId.set(finding.ruleId, {
        id: finding.ruleId,
        ...(finding.url ? { helpUri: finding.url } : {}),
        defaultConfiguration: { level },
      });
      continue;
    }
    // First non-empty helpUri wins: a later duplicate may carry the URL the
    // first finding lacked; conflicting URLs keep the first one seen.
    // CodeScanFinding has no other rule-level metadata fields (description
    // is the per-result message), so helpUri is the only merged field here.
    if (!existing.helpUri && finding.url) existing.helpUri = finding.url;
    const current = (
      existing.defaultConfiguration as { level: "error" | "warning" | "note" }
    ).level;
    if (LEVEL_RANK[level] > LEVEL_RANK[current]) {
      existing.defaultConfiguration = { level };
    }
  }
  return [...byId.values()];
}

export function findingsToSarifResult(
  findings: CodeScanFinding[],
  tool: { name: string; version: string },
): Record<string, unknown> {
  return buildMultiRunSarif([{ tool, findings }]);
}

export function buildMultiRunSarif(
  runs: Array<{
    tool: { name: string; version: string };
    findings: CodeScanFinding[];
  }>,
): Record<string, unknown> {
  // SARIF 2.1.0 requires at least one run; fail fast instead of emitting
  // a schema-invalid document a consumer's upload would reject.
  if (runs.length === 0)
    throw new Error("buildMultiRunSarif requires at least one run");
  return {
    version: "2.1.0",
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    runs: runs.map((run) => {
      const informationUri = Object.hasOwn(INFORMATION_URIS, run.tool.name)
        ? INFORMATION_URIS[run.tool.name]
        : undefined;
      return {
        tool: {
          driver: {
            name: run.tool.name,
            version: run.tool.version,
            ...(informationUri ? { informationUri } : {}),
            rules: rulesFor(run.findings),
          },
        },
        results: run.findings.map(sarifResult),
      };
    }),
  };
}
