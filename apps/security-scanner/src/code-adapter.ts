export type CodeSeverity =
  "malware" | "critical" | "high" | "medium" | "low" | "unknown";

export interface CodeScanFinding {
  matchKey?: string;
  tool: string;
  ruleId: string;
  severity?: CodeSeverity;
  file: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  description: string;
  url?: string;
}

export interface CodeScanInput {
  repoRoot: string;
  files?: string[];
  commitRange?: { base: string; head: string };
  signal: AbortSignal;
  spawn?: (
    argv: string[],
    input: { cwd?: string; signal?: AbortSignal },
  ) => Promise<{ stdout: string; stderr: string; exitCode: number }>;
}

export interface CodeScanResult {
  diagnostics?: string[];
  findings: CodeScanFinding[];
  sarif: unknown;
  complete: boolean;
  failOnFindings?: boolean;
  suppressedFindings?: Array<CodeScanFinding & { reason: string }>;
  excludedFiles?: string[];
}

export interface CodeScanContext {
  matchKeys?: readonly string[];
  options: Record<string, unknown>;
  spawn?: (
    argv: string[],
    input: { cwd?: string; signal?: AbortSignal },
  ) => Promise<{ stdout: string; stderr: string; exitCode: number }>;
}

export interface CodeScanAdapter {
  scan(
    input: CodeScanInput,
    context: CodeScanContext,
    signal: AbortSignal,
  ): Promise<CodeScanResult>;
}

export function normalizeSeverity(value: unknown): CodeSeverity {
  const normalized =
    typeof value === "string" ? value.toLowerCase() : "unknown";
  if (normalized === "blocker") return "malware";
  return ["malware", "critical", "high", "medium", "low"].includes(normalized)
    ? (normalized as CodeSeverity)
    : "unknown";
}
