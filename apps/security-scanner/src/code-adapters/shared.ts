import { bunExecutable } from "../bun-executable.ts";
import { binaryPath } from "../binaries.ts";
import {
  normalizeSeverity,
  type CodeScanContext,
  type CodeScanFinding,
} from "../code-adapter.ts";

function resolveBinary(tool: string): string {
  const cached = binaryPath(tool);
  if (cached) return cached;
  const onPath = Bun.which(tool);
  if (onPath) return onPath;
  throw new Error(
    `${tool} binary not found. Install it (e.g. brew install ${tool}) or run with --download-binaries.`,
  );
}

function defaultSpawnFor(
  tool: string,
  env?: Record<string, string | undefined>,
) {
  return async (
    argv: string[],
    input: { cwd?: string; signal?: AbortSignal },
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> => {
    const binary = resolveBinary(tool);
    const resolved =
      tool === "codex-security" && binary === binaryPath(tool)
        ? [bunExecutable(), binary, ...argv.slice(1)]
        : [binary, ...argv.slice(1)];
    const proc = Bun.spawn(resolved, {
      ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
      ...(env ? { env: { ...process.env, ...env } } : {}),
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

type MatchKey = (context: unknown, value: unknown) => string | undefined;

function normalizeSarif(
  tool: string,
  payload: unknown,
  defaultSeverity: CodeScanFinding["severity"] = "unknown",
  resolveKey?: MatchKey,
): CodeScanFinding[] {
  const runs = (payload as { runs?: unknown[] } | undefined)?.runs;
  // Real SARIF puts the rule URL on tool.driver.rules[].helpUri (keyed by
  // rule id, referenced from results via ruleId/ruleIndex), not on results.
  const entries: { raw: any; url: string | undefined }[] = [];
  for (const run of Array.isArray(runs) ? runs : []) {
    const rules = (
      run as {
        tool?: { driver?: { rules?: any[] } };
        results?: any[];
      }
    )?.tool?.driver?.rules;
    const ruleList = Array.isArray(rules) ? rules : [];
    const helpUriById = new Map<string, string>();
    for (const rule of ruleList) {
      if (typeof rule?.id === "string" && typeof rule?.helpUri === "string")
        helpUriById.set(rule.id, rule.helpUri);
    }
    const results = (run as { results?: unknown[] } | undefined)?.results;
    for (const raw of Array.isArray(results) ? results : []) {
      const byIndex =
        typeof (raw as any)?.ruleIndex === "number"
          ? ruleList[(raw as any).ruleIndex]?.helpUri
          : undefined;
      entries.push({
        raw,
        url:
          helpUriById.get(String((raw as any)?.ruleId ?? "")) ??
          (typeof byIndex === "string" ? byIndex : undefined),
      });
    }
  }
  return entries.map(({ raw, url: ruleUrl }) => {
    const location = raw?.locations?.[0]?.physicalLocation;
    const region = location?.region;
    const matchKey = resolveKey?.(
      location?.contextRegion?.snippet?.text,
      region?.snippet?.text,
    );
    if (resolveKey && location) delete location.contextRegion;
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
      ...(matchKey ? { matchKey } : {}),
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
      ...(raw?.url
        ? { url: String(raw.url) }
        : ruleUrl
          ? { url: ruleUrl }
          : {}),
    };
  });
}

export function parseSarif(
  stdout: string,
  tool: string,
  defaultSeverity: CodeScanFinding["severity"] = "unknown",
  resolveKey?: MatchKey,
): { findings: CodeScanFinding[]; sarif: unknown; complete: boolean } {
  try {
    const sarif = JSON.parse(stdout) as { version?: unknown; runs?: unknown };
    if (sarif?.version !== "2.1.0" || !Array.isArray(sarif.runs)) {
      return { findings: [], sarif: undefined, complete: false };
    }
    const findings = normalizeSarif(tool, sarif, defaultSeverity, resolveKey);
    return { findings, sarif, complete: true };
  } catch {
    return { findings: [], sarif: undefined, complete: false };
  }
}

export function ctxSpawn(
  context: CodeScanContext,
  tool: string,
  env?: Record<string, string | undefined>,
): (
  argv: string[],
  input: { cwd?: string; signal?: AbortSignal },
) => Promise<{ stdout: string; stderr: string; exitCode: number }> {
  if (context.spawn) return context.spawn;
  return defaultSpawnFor(tool, env);
}
