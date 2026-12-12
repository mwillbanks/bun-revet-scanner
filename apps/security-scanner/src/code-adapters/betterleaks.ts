import type {
  CodeScanAdapter,
  CodeScanContext,
  CodeScanInput,
  CodeScanResult,
} from "../code-adapter.ts";
import { ctxSpawn, parseSarif } from "./shared.ts";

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
    const targets = input.files?.length ? input.files : [input.repoRoot];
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
    let stdout = "";
    try {
      const out = await spawn(argv, { cwd: input.repoRoot, signal });
      stdout = out.stdout;
    } catch (error) {
      throw new Error(
        `Failed to run betterleaks: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const parsed = parseSarif(stdout, "betterleaks", "high");
    return {
      findings: parsed.findings,
      sarif: parsed.sarif,
      complete: parsed.complete,
    };
  },
};
