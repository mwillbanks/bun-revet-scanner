import { binaryPath } from "../binaries.ts";
import {
  normalizeSeverity,
  type CodeScanContext,
  type CodeScanFinding,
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
      ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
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
  const runs = (payload as { runs?: unknown[] } | undefined)?.runs;
  const results = (Array.isArray(runs) ? runs : []).flatMap((run) =>
    Array.isArray((run as { results?: unknown[] } | undefined)?.results)
      ? (run as { results: unknown[] }).results
      : [],
  );
  return results.map((raw: any) => {
    const location = raw?.locations?.[0]?.physicalLocation;
    const region = location?.region;
    const level =
      typeof raw?.level === "string" ? raw.level.toLowerCase() : undefined;
    const severity =
      (level ? LEVEL_TO_SEVERITY[level] : undefined) ??
      (typeof raw?.properties?.severity === "string"
        ? normalizeSeverity(raw.properties.severity)
        : undefined) ??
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
    const sarif = JSON.parse(stdout) as { version?: unknown; runs?: unknown };
    if (sarif?.version !== "2.1.0" || !Array.isArray(sarif.runs)) {
      return { findings: [], sarif: undefined, complete: false };
    }
    const findings = normalizeSarif(tool, sarif, defaultSeverity);
    return { findings, sarif, complete: true };
  } catch {
    return { findings: [], sarif: undefined, complete: false };
  }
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
