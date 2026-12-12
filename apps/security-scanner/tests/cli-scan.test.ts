import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main, prepareInit } from "../src/cli.ts";

// Unit suite: pure/mocked CLI cases only. Cases that spawn real git
// processes live in cli-scan.integration.test.ts (per the repo rule that
// tests starting real processes belong in the integration suite).

const roots: string[] = [];
function project(): string {
  const root = mkdtempSync(join(tmpdir(), "revet-cli-scan-"));
  roots.push(root);
  return root;
}

async function captureConsole(
  run: () => Promise<number>,
): Promise<{ code: number; stdout: string; stderr: string }> {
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
    const code = await run();
    return { code, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("scan subcommand", () => {
  for (const section of ["deps", "secrets", "code"] as const) {
    test(`restricted scans reject enabled ${section} custom adapters before importing them`, async () => {
      const root = project();
      const marker = join(root, "adapter-executed");
      writeFileSync(
        join(root, "plugin.ts"),
        `await Bun.write(${JSON.stringify(marker)}, "bad"); export default { scan() { throw new Error("untrusted"); } };`,
      );
      const adapters = {
        custom: [{ name: "untrusted", module: "./plugin.ts", enabled: true }],
      };
      const revetScanner =
        section === "deps"
          ? { adapters }
          : {
              [section === "secrets" ? "secret_scanning" : "code_scanning"]: {
                adapters,
              },
            };
      writeFileSync(
        join(root, "package.json"),
        JSON.stringify({ revetScanner }),
      );
      const result = await captureConsole(() =>
        main(["scan", "--kind", section, "--no-custom-adapters"], root),
      );
      expect(result.code).toBe(1);
      expect(result.stderr).toContain(
        "Custom adapters are disabled for this scan",
      );
      expect(existsSync(marker)).toBe(false);
    });
  }

  test("restricted scans accept disabled custom adapters", async () => {
    const root = project();
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        revetScanner: {
          code_scanning: {
            adapters: {
              custom: [
                { name: "inactive", module: "./absent.ts", enabled: false },
              ],
            },
          },
        },
      }),
    );
    const result = await captureConsole(() =>
      main(
        ["scan", "--kind", "code", "--files", "", "--no-custom-adapters"],
        root,
      ),
    );
    expect(result.code).toBe(0);
  });

  test("restricted scans ignore enabled custom adapters for other kinds", async () => {
    const root = project();
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        revetScanner: {
          adapters: {
            custom: [
              { name: "deps-only", module: "./absent.ts", enabled: true },
            ],
          },
        },
      }),
    );
    const result = await captureConsole(() =>
      main(
        ["scan", "--kind", "code", "--files", "", "--no-custom-adapters"],
        root,
      ),
    );
    expect(result.code).toBe(0);
  });

  test("missing --kind is a usage error", async () => {
    const root = project();
    const code = await main(["scan"], root);
    expect(code).toBe(2);
  });

  test("unknown flag is a usage error", async () => {
    const root = project();
    const code = await main(["scan", "--kind", "secrets", "--bogus"], root);
    expect(code).toBe(2);
  });

  test("unknown kind is a usage error", async () => {
    const root = project();
    const code = await main(["scan", "--kind", "nope"], root);
    expect(code).toBe(2);
  });

  test("scan accepts secrets/code/deps kinds", async () => {
    const root = project();
    // Empty file lists exercise kind selection without invoking scanner
    // binaries. Dependency scanning has no lockfile in this project.
    for (const kind of ["secrets", "code"]) {
      const code = await main(["scan", "--kind", kind, "--files", ""], root);
      expect(code).toBe(0);
    }
    expect(await main(["scan", "--kind", "deps"], root)).not.toBe(2);
  });

  test("--format json parses", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--files", "", "--format", "json"],
      root,
    );
    expect(code).toBe(0);
  });

  test("--output with a path parses and writes under root", async () => {
    const root = project();
    const output = join(root, "out.sarif");
    const code = await main(
      ["scan", "--kind", "secrets", "--files", "", "--output", output],
      root,
    );
    expect(code).toBe(0);
    expect(existsSync(output)).toBe(true);
    const parsed = JSON.parse(readFileSync(output, "utf8")) as {
      version?: string;
    };
    expect(parsed.version).toBe("2.1.0");
  });

  test("empty --files is a clean no-op (adapters not invoked)", async () => {
    const root = project();
    for (const files of ["", "  \n  "]) {
      const code = await main(
        ["scan", "--kind", "secrets", "--files", files],
        root,
      );
      expect(code).toBe(0);
    }
    const output = join(root, "out.sarif");
    const code = await main(
      [
        "scan",
        "--kind",
        "secrets",
        "--files",
        "",
        "--format",
        "sarif",
        "--output",
        output,
      ],
      root,
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(readFileSync(output, "utf8")) as {
      runs?: Array<{
        results?: unknown;
        tool?: { driver?: { name?: string; version?: string } };
      }>;
    };
    expect(parsed.runs).toHaveLength(1);
    expect(parsed.runs?.[0]?.results).toEqual([]);
    // Same tool identity a real secrets scan emits, so uploading this
    // run clears betterleaks alerts instead of adding a spurious tool.
    expect(parsed.runs?.[0]?.tool?.driver?.name).toBe("betterleaks");
    expect(parsed.runs?.[0]?.tool?.driver?.version).toBe("1.0.0");
  });

  // Findings-level annotation formatting/stderr routing is pinned in
  // github-annotations.test.ts; here the flag only needs to parse on a
  // clean scan without polluting stdout (incl. the JSON document).
  test("--annotate parses on a clean scan and keeps stdout pure", async () => {
    const root = project();
    const { code, stdout } = await captureConsole(() =>
      main(["scan", "--kind", "secrets", "--files", "", "--annotate"], root),
    );
    expect(code).toBe(0);
    expect(stdout).not.toContain("::error");
    expect(stdout).not.toContain("::warning");
    expect(stdout).not.toContain("::notice");

    const json = await captureConsole(() =>
      main(
        [
          "scan",
          "--kind",
          "secrets",
          "--files",
          "",
          "--format",
          "json",
          "--annotate",
        ],
        root,
      ),
    );
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout)).toMatchObject({ findings: [] });
  });

  test("--annotate emits findings as stderr annotations; without it, none", async () => {
    const root = project();
    const modulePath = join(root, "custom-adapter.ts");
    writeFileSync(
      modulePath,
      `export const adapter = { scan: async () => ({ findings: [{ tool: "my-custom", ruleId: "my-custom:example", severity: "high", file: "src/a.ts", line: 3, column: 1, description: "Example finding" }], sarif: {}, complete: true }) };\n`,
    );
    writeFileSync(
      join(root, "revet-scanner.toml"),
      [
        "[secret_scanning]",
        "[secret_scanning.policy]",
        'mode = "fallback-tree"',
        'fatal_severities = ["high"]',
        'warn_severities = ["medium"]',
        "[[secret_scanning.policy.tree]]",
        'id = "primary"',
        'adapters = ["my-custom"]',
        'require = "all"',
        'on_failure = "apply_fail_mode"',
        "[secret_scanning.adapters.betterleaks]",
        "enabled = false",
        "[[secret_scanning.adapters.custom]]",
        'name = "my-custom"',
        `module = ${JSON.stringify(modulePath)}`,
        "enabled = true",
        "",
      ].join("\n"),
    );
    const base = ["scan", "--kind", "secrets", "--files", "src/a.ts"];
    const annotated = await captureConsole(() =>
      main([...base, "--annotate"], root),
    );
    expect(annotated.code).toBe(1);
    expect(annotated.stderr).toContain("::error file=src/a.ts,line=3");
    expect(annotated.stderr).toContain("Example finding");
    expect(annotated.stdout).not.toContain("::error");

    const plain = await captureConsole(() => main(base, root));
    expect(plain.code).toBe(1);
    expect(plain.stderr).not.toContain("::error");
    expect(plain.stdout).not.toContain("::error");
  });

  test("--staged and --files together are a usage error", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--staged", "--files", "a.ts"],
      root,
    );
    expect(code).toBe(2);
  });

  test("SARIF to stdout keeps stdout valid JSON; summary goes to stderr", async () => {
    const root = project();
    const { code, stdout, stderr } = await captureConsole(() =>
      main(
        ["scan", "--kind", "secrets", "--files", "", "--format", "sarif"],
        root,
      ),
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout) as { version?: string; runs?: unknown };
    expect(parsed.version).toBe("2.1.0");
    expect(Array.isArray(parsed.runs)).toBe(true);
    expect(stderr).toContain("0 findings");
  });

  test("--format json emits valid JSON on stdout", async () => {
    const root = project();
    const { code, stdout } = await captureConsole(() =>
      main(
        ["scan", "--kind", "secrets", "--files", "", "--format", "json"],
        root,
      ),
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout) as {
      kind?: string;
      findings?: unknown;
      complete?: boolean;
      failOnFindings?: boolean;
      tools?: unknown;
    };
    expect(parsed.kind).toBe("secrets");
    expect(parsed.complete).toBe(true);
    expect(parsed.failOnFindings).toBe(false);
    expect(parsed.tools).toEqual([]);
    expect(Array.isArray(parsed.findings)).toBe(true);
    expect(parsed.findings).toEqual([]);
  });

  test("--format json honors --output under root", async () => {
    const root = project();
    const output = join(root, "nested", "out.json");
    const code = await main(
      [
        "scan",
        "--kind",
        "secrets",
        "--files",
        "",
        "--format",
        "json",
        "--output",
        output,
      ],
      root,
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(readFileSync(output, "utf8")) as {
      findings?: unknown;
    };
    expect(parsed.findings).toEqual([]);
  });

  test("--format sarif with --output writes SARIF to the file and summary to stdout", async () => {
    const root = project();
    const output = join(root, "out.sarif");
    const { code, stdout } = await captureConsole(() =>
      main(
        [
          "scan",
          "--kind",
          "secrets",
          "--files",
          "",
          "--format",
          "sarif",
          "--output",
          output,
        ],
        root,
      ),
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(readFileSync(output, "utf8")) as {
      version?: string;
    };
    expect(parsed.version).toBe("2.1.0");
    expect(stdout).toContain("0 findings");
  });
});

describe("scan subcommand edge cases", () => {
  test("--help prints usage and exits 0", async () => {
    const root = project();
    const code = await main(["scan", "--help"], root);
    expect(code).toBe(0);
  });

  test("invalid --format is a usage error", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--format", "xml"],
      root,
    );
    expect(code).toBe(2);
  });

  test("--changed and --files together are a usage error", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--changed", "main", "--files", "a.ts"],
      root,
    );
    expect(code).toBe(2);
  });

  test("--changed-head without --changed is a usage error", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "secrets", "--changed-head", "abc123"],
      root,
    );
    expect(code).toBe(2);
  });

  test("--commits-head without --commits is a usage error", async () => {
    const root = project();
    expect(
      await main(["scan", "--kind", "secrets", "--commits-head", "HEAD"], root),
    ).toBe(2);
  });

  test("--commits only applies to secrets and excludes other selectors", async () => {
    const root = project();
    expect(
      await main(["scan", "--kind", "code", "--commits", "HEAD"], root),
    ).toBe(2);
    expect(
      await main(
        ["scan", "--kind", "secrets", "--commits", "HEAD", "--files", "a.ts"],
        root,
      ),
    ).toBe(2);
  });

  test("--staged does not apply to the deps kind", async () => {
    const root = project();
    const code = await main(["scan", "--kind", "deps", "--staged"], root);
    expect(code).toBe(2);
  });

  test("--files with the deps kind is a usage error", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "deps", "--files", "a.ts"],
      root,
    );
    expect(code).toBe(2);
  });

  test("hook with unknown subcommand is a usage error", async () => {
    const root = project();
    const code = await main(["hook", "nope", "--kind", "secrets"], root);
    expect(code).toBe(2);
  });

  test("hook with unknown kind is a usage error", async () => {
    const root = project();
    const code = await main(["hook", "install", "--kind", "deps"], root);
    expect(code).toBe(2);
  });

  test("hook with unknown mode is a usage error", async () => {
    const root = project();
    const code = await main(
      ["hook", "install", "--kind", "code", "--mode", "post-merge"],
      root,
    );
    expect(code).toBe(2);
  });

  test("hook with an unknown flag is a usage error", async () => {
    const root = project();
    const code = await main(
      ["hook", "install", "--kind", "secrets", "--bogus"],
      root,
    );
    expect(code).toBe(2);
  });

  test("init without --dry-run requires an interactive terminal", async () => {
    const root = project();
    const stdin = process.stdin as { isTTY?: boolean | undefined };
    const stdout = process.stdout as { isTTY?: boolean | undefined };
    const previousIn = stdin.isTTY;
    const previousOut = stdout.isTTY;
    stdin.isTTY = undefined;
    stdout.isTTY = undefined;
    try {
      await expect(main(["init"], root)).rejects.toThrow(
        /interactive terminal/,
      );
    } finally {
      stdin.isTTY = previousIn;
      stdout.isTTY = previousOut;
    }
  });
});

describe("scan subcommand more paths", () => {
  test("--download-binaries with the deps kind proceeds without tools", async () => {
    const root = project();
    const code = await main(
      ["scan", "--kind", "deps", "--download-binaries"],
      root,
    );
    expect(code).not.toBe(2);
  });

  test("deps with a missing lockfile exits 1", async () => {
    const root = project();
    const code = await main(["scan", "--kind", "deps"], root);
    expect(code).toBe(1);
  });

  test("deps with an empty lockfile scans clean and emits JSON", async () => {
    const root = project();
    writeFileSync(
      join(root, "bun.lock"),
      '{"lockfileVersion":1,"packages":{}}\n',
    );
    const { code, stdout } = await captureConsole(() =>
      main(["scan", "--kind", "deps", "--format", "json"], root),
    );
    expect(code).toBe(0);
    const parsed = JSON.parse(stdout) as { findings?: unknown };
    expect(parsed.findings).toEqual([]);
  });

  test("hook --help prints usage and exits 0", async () => {
    const root = project();
    const code = await main(["hook", "--help"], root);
    expect(code).toBe(0);
  });

  test("hook help subcommand exits 0", async () => {
    const root = project();
    const code = await main(["hook", "help"], root);
    expect(code).toBe(0);
  });

  test("--fail-on-findings and --no-fail-on-findings exit 0 on a clean scan", async () => {
    const root = project();
    await expect(
      main(
        ["scan", "--kind", "secrets", "--files", "", "--fail-on-findings"],
        root,
      ),
    ).resolves.toBe(0);
    await expect(
      main(
        ["scan", "--kind", "secrets", "--files", "", "--no-fail-on-findings"],
        root,
      ),
    ).resolves.toBe(0);
  });
});

describe("--format both", () => {
  test("both with SARIF on stdout: stdout is sole SARIF JSON, JSON document goes to stderr", async () => {
    const root = project();
    const { code, stdout, stderr } = await captureConsole(() =>
      main(
        ["scan", "--kind", "secrets", "--files", "", "--format", "both"],
        root,
      ),
    );
    expect(code).toBe(0);
    const sarif = JSON.parse(stdout) as { version?: string };
    expect(sarif.version).toBe("2.1.0");
    const doc = JSON.parse(stderr) as {
      kind?: string;
      findings?: unknown;
      complete?: boolean;
      failOnFindings?: boolean;
      tools?: unknown;
    };
    expect(doc.kind).toBe("secrets");
    expect(doc.findings).toEqual([]);
    expect(doc.complete).toBe(true);
    expect(doc.failOnFindings).toBe(false);
    expect(doc.tools).toEqual([]);
  });

  test("both with --output: SARIF written to file, JSON document on stdout, summary to stderr", async () => {
    const root = project();
    const output = join(root, "out.sarif");
    const { code, stdout, stderr } = await captureConsole(() =>
      main(
        [
          "scan",
          "--kind",
          "secrets",
          "--files",
          "",
          "--format",
          "both",
          "--output",
          output,
        ],
        root,
      ),
    );
    expect(code).toBe(0);
    const sarif = JSON.parse(readFileSync(output, "utf8")) as {
      version?: string;
    };
    expect(sarif.version).toBe("2.1.0");
    const doc = JSON.parse(stdout) as { findings?: unknown };
    expect(doc.findings).toEqual([]);
    expect(stderr).toContain("0 findings");
  });
});

describe("--download-binaries with an injected downloader", () => {
  const unusedTerminal = () => {
    throw new Error("no terminal in scan tests");
  };
  const noopSecret = async () => {};
  const noopSkills = async () => {};

  test("secrets downloads betterleaks and code downloads opengrep", async () => {
    const root = project();
    const calls: string[] = [];
    const downloadTool = async (tool: string) => {
      calls.push(tool);
    };
    for (const [kind, tool] of [
      ["secrets", "betterleaks"],
      ["code", "opengrep"],
    ] as const) {
      calls.length = 0;
      const code = await main(
        ["scan", "--kind", kind, "--files", "", "--download-binaries"],
        root,
        unusedTerminal,
        noopSecret,
        noopSkills,
        downloadTool,
      );
      expect(code).toBe(0);
      expect(calls).toEqual([tool]);
    }
  });

  test("downloads only enabled alternative adapters", async () => {
    const root = project();
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        revetScanner: {
          secret_scanning: {
            adapters: {
              betterleaks: { enabled: false },
              kingfisher: { enabled: true },
              trufflehog: { enabled: true },
            },
          },
          code_scanning: {
            adapters: {
              opengrep: { enabled: false },
              semgrep: { enabled: true },
              bearer: { enabled: true },
              "codex-security": { enabled: true },
            },
          },
        },
      }),
    );
    const calls: string[] = [];
    for (const [kind, expected] of [
      ["secrets", ["kingfisher", "trufflehog"]],
      ["code", ["semgrep", "bearer", "codex-security"]],
    ] as const) {
      calls.length = 0;
      const code = await main(
        ["scan", "--kind", kind, "--files", "", "--download-binaries"],
        root,
        unusedTerminal,
        noopSecret,
        noopSkills,
        async (tool) => {
          calls.push(tool);
        },
      );
      expect(code).toBe(0);
      expect(calls).toEqual([...expected]);
    }
  });

  test("a failed download exits 1 before scanning", async () => {
    const root = project();
    const downloadTool = async () => {
      throw new Error("offline");
    };
    const { code, stderr } = await captureConsole(() =>
      main(
        ["scan", "--kind", "secrets", "--files", "", "--download-binaries"],
        root,
        unusedTerminal,
        noopSecret,
        noopSkills,
        downloadTool,
      ),
    );
    expect(code).toBe(1);
    expect(stderr).toContain("Failed to download betterleaks: offline");
  });
});

describe("prepareInit guards", () => {
  test("intent setup requires a package.json", () => {
    const root = project();
    expect(() =>
      prepareInit(root, {
        adapters: [],
        mode: "fallback-tree",
        quorum: 1,
        intent: true,
      }),
    ).toThrow(/package\.json/);
  });

  test("an inline policy table cannot be edited safely", () => {
    const root = project();
    writeFileSync(
      join(root, "revet-scanner.toml"),
      'policy = { mode = "any" }\n',
    );
    expect(() => prepareInit(root)).toThrow(/Cannot edit \[policy\] safely/);
  });

  test("a key appearing inside a multiline string is not uniquely editable", () => {
    const root = project();
    writeFileSync(
      join(root, "revet-scanner.toml"),
      '[policy]\nnote = """\nmode = "ignore"\n"""\nmode = "any"\n',
    );
    expect(() => prepareInit(root)).toThrow(
      /Cannot locate policy\.mode uniquely/,
    );
  });
});
