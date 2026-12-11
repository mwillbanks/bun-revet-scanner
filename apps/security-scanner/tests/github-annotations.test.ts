import { describe, expect, test } from "bun:test";
import type { CodeScanFinding } from "../src/code-adapter.ts";
import { emitGithubAnnotations } from "../src/github-annotations.ts";

const finding = (overrides: Partial<CodeScanFinding> = {}): CodeScanFinding =>
  ({
    tool: "betterleaks",
    ruleId: "betterleaks:generic-api-key",
    severity: "high",
    file: "src/foo.ts",
    line: 12,
    column: 3,
    endLine: 12,
    endColumn: 40,
    description: "Generic API key detected",
    ...overrides,
  }) as CodeScanFinding;

/** Capture stderr lines written by emitGithubAnnotations, asserting stdout stays clean. */
function annotate(findings: CodeScanFinding[]): string[] {
  const originalLog = console.log;
  const originalError = console.error;
  const stdout: string[] = [];
  const stderr: string[] = [];
  console.log = (...args: unknown[]) => {
    stdout.push(args.map(String).join(" "));
  };
  console.error = (...args: unknown[]) => {
    stderr.push(args.map(String).join(" "));
  };
  try {
    emitGithubAnnotations(findings);
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
  expect(stdout).toEqual([]);
  return stderr;
}

describe("emitGithubAnnotations", () => {
  test("formats a full finding as one workflow command on stderr", () => {
    expect(annotate([finding()])).toEqual([
      "::error file=src/foo.ts,line=12,col=3,endLine=12,endColumn=40,title=betterleaks%3Ageneric-api-key::Generic API key detected",
    ]);
  });

  test("maps severities to error/warning/notice", () => {
    for (const severity of ["malware", "critical", "high"] as const) {
      expect(annotate([finding({ severity })])[0]).toStartWith("::error ");
    }
    expect(annotate([finding({ severity: "medium" })])[0]).toStartWith(
      "::warning ",
    );
    for (const severity of ["low", "unknown"] as const) {
      expect(annotate([finding({ severity })])[0]).toStartWith("::notice ");
    }
    const noSeverity = finding();
    delete noSeverity.severity;
    expect(annotate([noSeverity])[0]).toStartWith("::notice ");
  });

  test("omits properties the finding does not carry", () => {
    const bare = finding();
    delete bare.line;
    delete bare.column;
    delete bare.endLine;
    delete bare.endColumn;
    const [line] = annotate([bare]);
    expect(line).not.toContain("line=");
    expect(line).not.toContain("col=");
    expect(line).not.toContain("endLine=");
    expect(line).not.toContain("endColumn=");
    expect(line).toContain("file=src/foo.ts");
    expect(line).toContain("title=");
  });

  test("escapes the message so it stays on one line", () => {
    const [line] = annotate([
      finding({ description: "100% bad\r\nsecond\nline" }),
    ]);
    expect(line).not.toContain("\n");
    expect(line).not.toContain("\r");
    expect(line).toContain("100%25 bad%0D%0Asecond%0Aline");
  });

  test("escapes property delimiters while keeping delimiters intact", () => {
    const [line] = annotate([finding({ file: "src/a,b:c.ts" })]);
    expect(line).toContain("file=src/a%2Cb%3Ac.ts,line=12");
  });
});
