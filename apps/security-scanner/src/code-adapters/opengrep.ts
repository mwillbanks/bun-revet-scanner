import { devNull } from "node:os";
import type {
  CodeScanAdapter,
  CodeScanContext,
  CodeScanInput,
  CodeScanResult,
} from "../code-adapter.ts";
import { ctxSpawn, parseSarif } from "./shared.ts";

/**
 * opengrep adapter. Scans the repo root (or the given changed files, passed as
 * scan targets) and parses SARIF from stdout.
 */
export const opengrep: CodeScanAdapter = {
  async scan(
    input: CodeScanInput,
    context: CodeScanContext,
    signal: AbortSignal,
  ): Promise<CodeScanResult> {
    // The pinned CLI opens a log even in quiet mode. An explicit path still
    // enables debugging, while ordinary scans work with a read-only home.
    const spawn = ctxSpawn(context, "opengrep", {
      SEMGREP_LOG_FILE:
        process.env.SEMGREP_LOG_FILE ||
        (process.platform === "win32" ? "NUL" : devNull),
    });
    const options = context.options ?? {};
    const argv = ["opengrep", "scan", "--sarif", "--quiet"];
    const config =
      typeof options.config === "string" ? options.config : undefined;
    if (config) argv.push("--config", config);
    const targets = input.files ?? [input.repoRoot];
    argv.push(...targets);
    let stdout = "";
    let exitCode = 0;
    try {
      const out = await spawn(argv, { cwd: input.repoRoot, signal });
      stdout = out.stdout;
      exitCode = out.exitCode;
    } catch (error) {
      throw new Error(
        `Failed to run opengrep: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const parsed = parseSarif(stdout, "opengrep", "high");
    return {
      findings: parsed.findings,
      sarif: parsed.sarif,
      // A non-zero exit means a fatal/partial scan even if SARIF was emitted.
      complete: parsed.complete && exitCode === 0,
    };
  },
};
