import { binaryPath } from "../binaries.ts";
import {
  normalizeSeverity,
  type CodeScanContext,
  type CodeScanFinding,
  type CodeScanInput,
  type CodeScanResult,
} from "../code-adapter.ts";

export function resolveBinary(tool: string): string {
  const cached = binaryPath(tool);
  if (cached) return cached;
  const onPath = Bun.which(tool);
  if (onPath) return onPath;
  throw new Error(
    `${tool} binary not found. Install it (e.g. brew install ${tool}) or run with --download-binaries.`,
  );
}

function defaultSpawnFor(tool: string) {
  return async (
    argv: string[],
    input: { cwd?: string; signal?: AbortSignal },
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> => {
    const resolved = [resolveBinary(tool), ...argv.slice(1)];
    const proc = Bun.spawn(resolved, {
      cwd: input.cwd,
      stdout: "pipe",
      stderr: "pipe",
      ...(input.signal ? { signal: input.signal } : {}),
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, exitCode };
  };
}

const LEVEL_TO_SEVERITY: Record<string, CodeScanFinding["severity"]> = {
  error: "high",
  warning: "medium",
  note: "low",
  none: "unknown",
};

export function normalizeSarif(
  tool: string,
  payload: unknown,
  defaultSeverity: CodeScanFinding["severity"] = "unknown",
): CodeScanFinding[] {
  const run = (payload as { runs?: unknown[] } | undefined)?.runs?.[0] as
    { results?: unknown[] } | undefined;
  const results = Array.isArray(run?.results) ? run.results : [];
  return results.map((raw: any) => {
    const location = raw?.locations?.[0]?.physicalLocation;
    const region = location?.region;
    const level =
      typeof raw?.level === "string" ? raw.level.toLowerCase() : undefined;
    const severity =
      (level ? LEVEL_TO_SEVERITY[level] : undefined) ??
      normalizeSeverity(raw?.properties?.severity) ??
      defaultSeverity;
    return {
      tool,
      ruleId: String(raw?.ruleId ?? "unknown"),
      severity: severity ?? defaultSeverity,
      file: String(location?.artifactLocation?.uri ?? ""),
      ...(region?.startLine !== undefined
        ? { line: Number(region.startLine) }
        : {}),
      ...(region?.startColumn !== undefined
        ? { column: Number(region.startColumn) }
        : {}),
      ...(region?.endLine !== undefined
        ? { endLine: Number(region.endLine) }
        : {}),
      ...(region?.endColumn !== undefined
        ? { endColumn: Number(region.endColumn) }
        : {}),
      description: String(raw?.message?.text ?? ""),
      ...(raw?.url ? { url: String(raw.url) } : {}),
    };
  });
}

export function parseSarif(
  stdout: string,
  tool: string,
  defaultSeverity: CodeScanFinding["severity"] = "unknown",
): { findings: CodeScanFinding[]; sarif: unknown; complete: boolean } {
  try {
    const sarif = JSON.parse(stdout);
    const findings = normalizeSarif(tool, sarif, defaultSeverity);
    return { findings, sarif, complete: true };
  } catch {
    return { findings: [], sarif: undefined, complete: false };
  }
}

export function buildArgv(
  binary: string,
  args: string[],
  input: CodeScanInput,
  options: Record<string, unknown>,
): string[] {
  const argv = [binary, ...args];
  const files = input.files ?? [];
  if (files.length) argv.push(...files);
  return argv;
}

export function ctxSpawn(
  context: CodeScanContext,
  tool: string,
): (
  argv: string[],
  input: { cwd?: string; signal?: AbortSignal },
) => Promise<{ stdout: string; stderr: string; exitCode: number }> {
  if (context.spawn) return context.spawn;
  return defaultSpawnFor(tool);
}

export function result(
  findings: CodeScanFinding[],
  sarif: unknown,
  complete: boolean,
): CodeScanResult {
  return { findings, sarif, complete };
}
