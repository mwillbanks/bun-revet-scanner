import type {
  CodeScanAdapter,
  CodeScanContext,
  CodeScanInput,
  CodeScanResult,
} from "../code-adapter.ts";
import { ctxSpawn, parseSarif } from "./shared.ts";

// Betterleaks starts a generic match inside a field name. Inspect only the
// prefix immediately before this result's value, never another key on its line.
function fieldKey(context: unknown, value: unknown): string | undefined {
  if (typeof context !== "string" || typeof value !== "string" || !value)
    return;
  const quoted = context.endsWith(value + '"');
  if (!quoted && !context.endsWith(value)) return;
  const prefix = context.slice(0, -(value.length + Number(quoted)));
  const query = /[?&]([\w-]+)=$/.exec(prefix);
  if (query) return query[1];
  if (quoted) return /"([\w-]+)"[ \t]*:[ \t]*"$/.exec(prefix)?.[1];
  return /(?:^|\n)[ \t]*([\w-]+):[ \t]*$/.exec(prefix)?.[1];
}

/**
 * betterleaks adapter. Scans the repo root (or the given changed files, passed
 * as positional targets in one invocation) and parses SARIF from stdout.
 *
 * betterleaks exits non-zero when findings are present, so a non-zero exit is
 * only an error when SARIF cannot be parsed.
 */
export const betterleaks: CodeScanAdapter = {
  async scan(
    input: CodeScanInput,
    context: CodeScanContext,
    signal: AbortSignal,
  ): Promise<CodeScanResult> {
    const spawn = ctxSpawn(context, "betterleaks");
    // The process runs from repoRoot. An absolute target produces absolute SARIF paths.
    const targets = input.files?.length ? input.files : ["."];
    const argv = input.commitRange
      ? [
          "betterleaks",
          "git",
          "--report-format",
          "sarif",
          "--report-path",
          "-",
          `--log-opts=${input.commitRange.base}..${input.commitRange.head}`,
        ]
      : [
          "betterleaks",
          "dir",
          "--report-format",
          "sarif",
          "--report-path",
          "-",
          ...targets,
        ];
    const keys = context.matchKeys;
    if (keys?.length) argv.splice(2, 0, "--match-context=-128C,+0C");
    let stdout = "";
    try {
      const out = await spawn(argv, { cwd: input.repoRoot, signal });
      stdout = out.stdout;
    } catch (error) {
      throw new Error(
        `Failed to run betterleaks: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const parsed = parseSarif(
      stdout,
      "betterleaks",
      "high",
      keys?.length
        ? (context, value) => {
            const key = fieldKey(context, value);
            return key && keys.includes(key) ? key : undefined;
          }
        : undefined,
    );
    return {
      findings: parsed.findings,
      sarif: parsed.sarif,
      complete: parsed.complete,
    };
  },
};
