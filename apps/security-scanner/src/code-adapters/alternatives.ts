import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CodeScanAdapter,
  CodeScanContext,
  CodeScanInput,
  CodeScanResult,
} from "../code-adapter.ts";
import { ctxSpawn, parseSarif } from "./shared.ts";

async function sarifScan(
  tool: string,
  argv: string[],
  input: CodeScanInput,
  context: CodeScanContext,
  signal: AbortSignal,
  successCodes: readonly number[] = [0],
): Promise<CodeScanResult> {
  const { stdout, exitCode } = await ctxSpawn(context, tool)(argv, {
    cwd: input.repoRoot,
    signal,
  });
  const parsed = parseSarif(stdout, tool, "high");
  return {
    ...parsed,
    complete: parsed.complete && successCodes.includes(exitCode),
  };
}

export const kingfisher: CodeScanAdapter = {
  scan(input, context, signal) {
    return sarifScan(
      "kingfisher",
      [
        "kingfisher",
        "scan",
        "--git-history",
        "none",
        "--no-validate",
        "--no-update-check",
        "--redact",
        "--format",
        "sarif",
        ...(input.files ?? [input.repoRoot]),
      ],
      input,
      context,
      signal,
      // Kingfisher reports findings with exit 200, not 0.
      [0, 200, 205],
    );
  },
};

export const trufflehog: CodeScanAdapter = {
  scan(input, context, signal) {
    return sarifScan(
      "trufflehog",
      [
        "trufflehog",
        "filesystem",
        "--sarif",
        "--no-update",
        "--no-verification",
        "--fail-on-scan-errors",
        ...(input.files ?? [input.repoRoot]),
      ],
      input,
      context,
      signal,
    );
  },
};

export const semgrep: CodeScanAdapter = {
  scan(input, context, signal) {
    return sarifScan(
      "semgrep",
      [
        "semgrep",
        "scan",
        "--sarif",
        "--quiet",
        "--no-error",
        "--metrics",
        "off",
        "--config",
        "p/security-audit",
        ...(input.files ?? [input.repoRoot]),
      ],
      input,
      context,
      signal,
    );
  },
};

export const bearer: CodeScanAdapter = {
  async scan(input, context, signal) {
    const targets = input.files ?? [input.repoRoot];
    const reports: CodeScanResult[] = [];
    let next = 0;
    const scanNext = async () => {
      while (next < targets.length) {
        const index = next++;
        reports[index] = await sarifScan(
          "bearer",
          [
            "bearer",
            "scan",
            "--format",
            "sarif",
            "--quiet",
            "--disable-version-check",
            "--exit-code",
            "0",
            targets[index]!,
          ],
          input,
          context,
          signal,
        );
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(4, targets.length) }, scanNext),
    );
    return {
      findings: reports.flatMap((report) => report.findings),
      sarif: {
        version: "2.1.0",
        runs: reports.flatMap(
          (report) =>
            (report.sarif as { runs?: unknown[] } | undefined)?.runs ?? [],
        ),
      },
      complete: reports.every((report) => report.complete),
    };
  },
};

export const codexSecurity: CodeScanAdapter = {
  async scan(input, context, signal) {
    const outputDir = await mkdtemp(join(tmpdir(), "revet-codex-security-"));
    try {
      const spawn = ctxSpawn(context, "codex-security");
      const args = [
        "codex-security",
        "scan",
        input.repoRoot,
        "--headless",
        "--format",
        "json",
        "--output-dir",
        outputDir,
        ...(input.files?.flatMap((file) => ["--path", file]) ?? []),
      ];
      const scan = await spawn(args, { cwd: input.repoRoot, signal });
      if (scan.exitCode !== 0)
        return { findings: [], sarif: undefined, complete: false };
      const exported = await spawn(
        [
          "codex-security",
          "export",
          outputDir,
          "--export-format",
          "sarif",
          "--source-root",
          input.repoRoot,
          "--output",
          "-",
        ],
        { cwd: input.repoRoot, signal },
      );
      const parsed = parseSarif(exported.stdout, "codex-security", "high");
      return {
        ...parsed,
        complete: parsed.complete && exported.exitCode === 0,
      };
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  },
};
