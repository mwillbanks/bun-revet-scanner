import type {
  CodeScanAdapter,
  CodeScanContext,
  CodeScanInput,
  CodeScanResult,
} from "../code-adapter.ts";
import {
  ctxSpawn,
  parseSarif,
} from "./shared.ts";

/**
 * gitleaks adapter. Scans a repo root (or the given changed files, one
 * invocation per file) and parses SARIF from stdout.
 *
 * gitleaks exits 1 when findings are present, so a non-zero exit is only an
 * error when SARIF cannot be parsed.
 */
export const gitleaks: CodeScanAdapter = {
  async scan(input: CodeScanInput, context: CodeScanContext, signal: AbortSignal): Promise<CodeScanResult> {
    const spawn = ctxSpawn(context, "gitleaks");
    const files = input.files ?? [];
    const findings: CodeScanResult["findings"] = [];
    let sarif: unknown;
    let complete = true;
    const targets = files.length ? files : [input.repoRoot];
    for (const target of targets) {
      const argv = [
        "gitleaks",
        "dir",
        "--no-git",
        "--report-format",
        "sarif",
        "--report-path",
        "-",
        target,
      ];
      let stdout = "";
      try {
        const out = await spawn(argv, { cwd: input.repoRoot, signal });
        stdout = out.stdout;
      } catch (error) {
        throw new Error(
          `Failed to run gitleaks: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      const parsed = parseSarif(stdout, "gitleaks", "high");
      if (!parsed.complete) {
        complete = false;
        continue;
      }
      sarif = parsed.sarif;
      findings.push(...parsed.findings);
    }
    return { findings, sarif, complete };
  },
};
