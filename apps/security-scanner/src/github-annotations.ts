import type { CodeScanFinding } from "./code-adapter.ts";
import { SARIF_LEVELS } from "./sarif.ts";

const COMMAND_LEVELS: Record<
  (typeof SARIF_LEVELS)[keyof typeof SARIF_LEVELS],
  "error" | "warning" | "notice"
> = {
  error: "error",
  warning: "warning",
  note: "notice",
};

function escapeMessage(value: string): string {
  return value
    .replaceAll("%", "%25")
    .replaceAll("\r", "%0D")
    .replaceAll("\n", "%0A");
}

function escapeProperty(value: string): string {
  return escapeMessage(value).replaceAll(":", "%3A").replaceAll(",", "%2C");
}

function formatGithubAnnotation(finding: CodeScanFinding): string {
  const properties = [`file=${escapeProperty(finding.file)}`];
  if (finding.line !== undefined) properties.push(`line=${finding.line}`);
  if (finding.column !== undefined) properties.push(`col=${finding.column}`);
  if (finding.endLine !== undefined)
    properties.push(`endLine=${finding.endLine}`);
  if (finding.endColumn !== undefined)
    properties.push(`endColumn=${finding.endColumn}`);
  properties.push(`title=${escapeProperty(finding.ruleId)}`);
  const level = COMMAND_LEVELS[SARIF_LEVELS[finding.severity ?? "unknown"]];
  return `::${level} ${properties.join(",")}::${escapeMessage(finding.description)}`;
}

export function emitGithubAnnotations(findings: CodeScanFinding[]): void {
  for (const finding of findings) {
    console.error(formatGithubAnnotation(finding));
  }
}
