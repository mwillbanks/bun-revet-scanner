export interface PackageInput {
  name: string;
  version: string;
}
export const SEVERITIES = [
  "malware",
  "critical",
  "high",
  "medium",
  "low",
  "unknown",
] as const;
export type Severity = (typeof SEVERITIES)[number];
export interface Finding {
  package: PackageInput;
  id: string;
  aliases?: string[];
  severity?: Severity;
  level?: "fatal" | "warn";
  description: string;
  url?: string;
}
export interface BatchResult {
  findings: Finding[];
  complete: boolean;
}
export type SecureFetch = (
  url: string | URL,
  init?: RequestInit,
) => Promise<Response>;
export interface AdapterContext {
  fetch: SecureFetch;
  options: Record<string, unknown>;
}
export interface Adapter {
  scan(
    packages: PackageInput[],
    context: AdapterContext,
    signal: AbortSignal,
  ): Promise<BatchResult>;
}
export interface WorkerRequest {
  id: number;
  provider: string;
  packages: PackageInput[];
  deadlineMs?: number;
  plugin?: { module: string; options: Record<string, unknown> };
  socketToken?: string;
}
export type WorkerMessage = WorkerRequest | { cancel: number };
export interface WorkerResult {
  id: number;
  result: BatchResult;
}
export interface WorkerFailure {
  id: number;
  error: true;
}
export type WorkerResponse = WorkerResult | WorkerFailure;
