import { describe, expect, test } from "bun:test";
import type { CodeScanFinding } from "../src/code-adapter.ts";
import {
  emitGithubAnnotations,
  formatGithubAnnotation,
} from "../src/github-annotations.ts";

type OptionalKeys =
  "severity" | "line" | "column" | "endLine" | "endColumn" | "url";
type FindingOverrides = Omit<Partial<CodeScanFinding>, OptionalKeys> & {
  [K in OptionalKeys]?: CodeScanFinding[K] | undefined;
};

const finding = (overrides: FindingOverrides = {}): CodeScanFinding =>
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

describe("formatGithubAnnotation", () => {
  test("formats a full finding as one workflow command", () => {
    expect(formatGithubAnnotation(finding())).toBe(
      "::error file=src/foo.ts,line=12,col=3,endLine=12,endColumn=40,title=betterleaks%3Ageneric-api-key::Generic API key detected",
    );
  });

  test("maps severities to error/warning/notice", () => {
    for (const severity of ["malware", "critical", "high"] as const) {
      expect(formatGithubAnnotation(finding({ severity }))).toStartWith(
        "::error ",
      );
    }
    expect(formatGithubAnnotation(finding({ severity: "medium" }))).toStartWith(
      "::warning ",
    );
    for (const severity of ["low", "unknown"] as const) {
      expect(formatGithubAnnotation(finding({ severity }))).toStartWith(
        "::notice ",
      );
    }
    expect(
      formatGithubAnnotation(finding({ severity: undefined })),
    ).toStartWith("::notice ");
  });

  test("omits properties the finding does not carry", () => {
    const line = formatGithubAnnotation(
      finding({
        line: undefined,
        column: undefined,
        endLine: undefined,
        endColumn: undefined,
      }),
    );
    expect(line).not.toContain("line=");
    expect(line).not.toContain("col=");
    expect(line).not.toContain("endLine=");
    expect(line).not.toContain("endColumn=");
    expect(line).toContain("file=src/foo.ts");
    expect(line).toContain("title=");
  });

  test("escapes the message so it stays on one line", () => {
    const line = formatGithubAnnotation(
      finding({ description: "100% bad\r\nsecond\nline" }),
    );
    expect(line).not.toContain("\n");
    expect(line).not.toContain("\r");
    expect(line).toContain("100%25 bad%0D%0Asecond%0Aline");
  });

  test("escapes property delimiters while keeping delimiters intact", () => {
    const line = formatGithubAnnotation(finding({ file: "src/a,b:c.ts" }));
    expect(line).toContain("file=src/a%2Cb%3Ac.ts,line=12");
  });
});

describe("emitGithubAnnotations", () => {
  test("writes annotations to stderr, not stdout", () => {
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
      emitGithubAnnotations([finding()]);
    } finally {
      console.log = originalLog;
      console.error = originalError;
    }
    expect(stdout).toEqual([]);
    expect(stderr).toEqual([formatGithubAnnotation(finding())]);
  });
});
