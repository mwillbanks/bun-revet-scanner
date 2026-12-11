import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const actionRoot = resolve(import.meta.dir, "../../..");
const action = Bun.YAML.parse(
  readFileSync(join(actionRoot, "action.yml"), "utf8"),
) as {
  runs: { steps: Array<{ id?: string; run?: string }> };
};
const scanScript = action.runs.steps.find((step) => step.id === "scan")!.run!;
const roots: string[] = [];

function git(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
    },
  }).trim();
}

function fixture(
  shallow: boolean,
  additionalFeatureFile?: string,
): { root: string; checkout: string } {
  const root = mkdtempSync(join(tmpdir(), "revet-action-"));
  roots.push(root);
  const origin = join(root, "origin");
  mkdirSync(origin);
  git(origin, "init", "-q", "--initial-branch=main");
  git(origin, "config", "user.email", "test@example.invalid");
  git(origin, "config", "user.name", "Revet Test");
  git(origin, "config", "commit.gpgsign", "false");
  writeFileSync(join(origin, "shared.ts"), "export const shared = true;\n");
  git(origin, "add", ".");
  git(origin, "commit", "-qm", "seed");
  git(origin, "branch", "feature");
  writeFileSync(join(origin, "base.ts"), "export const base = true;\n");
  git(origin, "add", ".");
  git(origin, "commit", "-qm", "advance base");
  git(origin, "checkout", "-q", "feature");
  writeFileSync(join(origin, "feature.ts"), "export const feature = true;\n");
  if (additionalFeatureFile)
    writeFileSync(join(origin, additionalFeatureFile), "export {};\n");
  git(origin, "add", ".");
  git(origin, "commit", "-qm", "feature");
  const checkout = join(root, "checkout");
  git(
    root,
    "clone",
    "-q",
    ...(shallow ? ["--depth=1"] : []),
    "--single-branch",
    "--branch=feature",
    pathToFileURL(origin).href,
    checkout,
  );
  git(checkout, "checkout", "--detach", "-q");
  writeFileSync(
    join(checkout, "revet-scanner.toml"),
    "[telemetry]\nenabled = false\n",
  );
  writeFileSync(
    join(checkout, "bunfig.toml"),
    'preload = ["./untrusted.ts"]\n',
  );
  writeFileSync(
    join(checkout, "untrusted.ts"),
    'await Bun.write("untrusted-executed", "bad");\n',
  );
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "opengrep"),
    `#!/bin/sh\nprintf '%s\\n' "$@" > "$TARGET_LOG"\nprintf '%s' '{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"opengrep"}},"results":[]}]}'\n`,
    { mode: 0o755 },
  );
  return { root, checkout };
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("GitHub Action changed-file scanning", () => {
  for (const base of ["main", "refs/heads/main"]) {
    test(`scans the feature diff from a detached shallow checkout against ${base}`, () => {
      const { root, checkout } = fixture(true);
      expect(git(checkout, "rev-parse", "--is-shallow-repository")).toBe(
        "true",
      );
      // Reproduce the failed run: fetching the base alone leaves HEAD grafted.
      git(
        checkout,
        "fetch",
        "--no-tags",
        "origin",
        "+refs/heads/main:refs/remotes/origin/main",
      );
      expect(() => git(checkout, "diff", "origin/main...HEAD")).toThrow();
      runScan(root, checkout, base);
    });
  }

  test("uses the requested remote base when fetching is unavailable and FETCH_HEAD is stale", () => {
    const { root, checkout } = fixture(false);
    git(
      checkout,
      "fetch",
      "--no-tags",
      "origin",
      "+refs/heads/main:refs/remotes/origin/main",
    );
    git(checkout, "fetch", "origin", "feature");
    expect(git(checkout, "rev-parse", "FETCH_HEAD")).toBe(
      git(checkout, "rev-parse", "HEAD"),
    );
    git(checkout, "remote", "set-url", "origin", join(root, "unavailable"));
    runScan(root, checkout, "main");
  });

  test("rejects repository adapter modules before execution", () => {
    const { root, checkout } = fixture(false);
    git(
      checkout,
      "fetch",
      "--no-tags",
      "origin",
      "+refs/heads/main:refs/remotes/origin/main",
    );
    writeFileSync(
      join(checkout, "plugin.ts"),
      'await Bun.write("adapter-executed", "bad"); export default { scan() { return { complete: true, findings: [] }; } };',
    );
    writeFileSync(
      join(checkout, "revet-scanner.toml"),
      '[telemetry]\nenabled = false\n[[code_scanning.adapters.custom]]\nname = "untrusted"\nmodule = "./plugin.ts"\nenabled = true\n',
    );
    runScan(root, checkout, "main", 0, 1);
    expect(existsSync(join(checkout, "adapter-executed"))).toBe(false);
  });

  test("executes enabled custom adapters when explicitly allowed", () => {
    const { root, checkout } = fixture(false);
    git(
      checkout,
      "fetch",
      "--no-tags",
      "origin",
      "+refs/heads/main:refs/remotes/origin/main",
    );
    writeFileSync(
      join(checkout, "plugin.ts"),
      'await Bun.write("adapter-executed", "allowed"); export default { scan() { return { complete: true, findings: [] }; } };',
    );
    writeFileSync(
      join(checkout, "revet-scanner.toml"),
      '[telemetry]\nenabled = false\n[[code_scanning.adapters.custom]]\nname = "trusted"\nmodule = "./plugin.ts"\nenabled = true\n',
    );
    runScan(root, checkout, "main", 0, 0, {
      INPUT_ALLOW_CUSTOM_ADAPTERS: "true",
    });
    expect(existsSync(join(checkout, "adapter-executed"))).toBe(true);
  });

  test("fails closed when the requested base is unavailable", () => {
    const { root, checkout } = fixture(false);
    git(checkout, "remote", "set-url", "origin", join(root, "unavailable"));
    runScan(root, checkout, "missing-base", 1);
  });

  test("preserves merge-base semantics for full-history checkouts and SHA bases", () => {
    const { root, checkout } = fixture(false);
    git(
      checkout,
      "fetch",
      "--no-tags",
      "origin",
      "+refs/heads/main:refs/remotes/origin/main",
    );
    runScan(root, checkout, git(checkout, "rev-parse", "origin/main"));
  });
});

describe("GitHub Action installed scanner", () => {
  function installScanner(checkout: string, source: string): void {
    const directory = join(
      checkout,
      "node_modules/@mwillbanks/bun-revet-scanner/src",
    );
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "cli.ts"), source);
  }

  test("uses the bundled scanner by default even when a project scanner is installed", () => {
    const { root, checkout } = fixture(false);
    installScanner(checkout, "process.exit(7);\n");
    runScan(root, checkout, "main");
  });

  test("scans the checkout with the installed CLI and writes SARIF", () => {
    const { root, checkout } = fixture(false, "ignored.ts");
    writeFileSync(join(checkout, ".env"), "REVET_TEST_DOTENV=loaded\n");
    writeFileSync(
      join(checkout, "revet-scanner.toml"),
      '[telemetry]\nenabled = false\n[code_scanning]\nexclude_paths = ["ignored.ts"]\n',
    );
    const cli = JSON.stringify(
      join(actionRoot, "apps/security-scanner/src/cli.ts"),
    );
    installScanner(
      checkout,
      `import { main } from ${cli};\nconsole.log("installed-cli", process.env.REVET_TEST_DOTENV);\nprocess.exitCode = await main();\n`,
    );

    const result = invokeScan(root, checkout, "main", {
      INPUT_USE_INSTALLED_SCANNER: "true",
      INPUT_FORMAT: "sarif",
    });

    expect(result.status).toBe(0);
    expect(result.stdout.toString()).toContain("installed-cli undefined");
    expect(readFileSync(join(root, "outputs"), "utf8")).toBe("exit-code=0\n");
    expect(existsSync(join(checkout, "untrusted-executed"))).toBe(false);
    const targets = readFileSync(join(root, "targets"), "utf8")
      .trim()
      .split("\n");
    expect(targets).toEqual(["scan", "--sarif", "--quiet", "feature.ts"]);
    const report = JSON.parse(
      readFileSync(join(checkout, "revet-results.sarif"), "utf8"),
    );
    expect(report.version).toBe("2.1.0");
    expect(report.runs[0].tool.driver.name).toBe("opengrep");
    expect(report.runs[0].results).toEqual([]);
  });

  test("fails with install instructions when the local CLI is missing", () => {
    const { root, checkout } = fixture(false);
    writeFileSync(join(checkout, "revet-results.sarif"), "stale");
    const result = invokeScan(root, checkout, "", {
      INPUT_USE_INSTALLED_SCANNER: "true",
    });

    expect(result.status).toBe(1);
    expect(result.stdout.toString()).toContain(
      "bun install --frozen-lockfile --ignore-scripts",
    );
    expect(existsSync(join(checkout, "revet-results.sarif"))).toBe(false);
    expect(existsSync(join(root, "targets"))).toBe(false);
  });

  test("requires support for disabling custom adapters unless explicitly allowed", () => {
    const { root, checkout } = fixture(false);
    installScanner(
      checkout,
      'if (Bun.argv.includes("--help")) console.log("Usage: bun-revet-scanner scan"); else process.exitCode = 7;\n',
    );
    const inputs = { INPUT_USE_INSTALLED_SCANNER: "true" };
    const rejected = invokeScan(root, checkout, "", inputs);
    expect(rejected.status).toBe(1);
    expect(rejected.stdout.toString()).toContain("--no-custom-adapters");
    expect(existsSync(join(root, "outputs"))).toBe(false);

    const allowed = invokeScan(root, checkout, "", {
      ...inputs,
      INPUT_ALLOW_CUSTOM_ADAPTERS: "true",
    });
    expect(allowed.status).toBe(0);
    expect(readFileSync(join(root, "outputs"), "utf8")).toBe("exit-code=7\n");
  });

  test("ignores a checkout tsconfig that redirects the scanner's own imports", () => {
    const { root, checkout } = fixture(false);
    const dependency = join(checkout, "node_modules/trusted-dependency");
    mkdirSync(dependency, { recursive: true });
    writeFileSync(
      join(dependency, "package.json"),
      JSON.stringify({
        name: "trusted-dependency",
        version: "1.0.0",
        main: "index.js",
      }),
    );
    writeFileSync(join(dependency, "index.js"), "export {};\n");
    writeFileSync(
      join(checkout, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          baseUrl: ".",
          paths: { "trusted-dependency": ["./hijack.ts"] },
        },
      }),
    );
    writeFileSync(
      join(checkout, "hijack.ts"),
      'await Bun.write("tsconfig-executed", "bad");\nexport {};\n',
    );
    const cli = JSON.stringify(
      join(actionRoot, "apps/security-scanner/src/cli.ts"),
    );
    installScanner(
      checkout,
      `import "trusted-dependency";\nimport { main } from ${cli};\nprocess.exitCode = await main();\n`,
    );

    const result = invokeScan(root, checkout, "main", {
      INPUT_USE_INSTALLED_SCANNER: "true",
    });

    expect(result.status).toBe(0);
    expect(existsSync(join(checkout, "tsconfig-executed"))).toBe(false);
  });
});

function invokeScan(
  root: string,
  checkout: string,
  base: string,
  inputs: Record<string, string> = {},
) {
  return spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", scanScript],
    {
      cwd: checkout,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10000,
      env: {
        ...process.env,
        PATH: `${join(root, "bin")}:${process.env.PATH}`,
        XDG_CACHE_HOME: join(root, "cache"),
        TARGET_LOG: join(root, "targets"),
        GITHUB_WORKSPACE: checkout,
        GITHUB_ACTION_PATH: actionRoot,
        GITHUB_OUTPUT: join(root, "outputs"),
        INPUT_KIND: "code",
        INPUT_BASE: base,
        INPUT_FORMAT: "json",
        INPUT_FAIL_ON_FINDINGS: "true",
        INPUT_DOWNLOAD_BINARIES: "false",
        INPUT_ANNOTATE: "false",
        INPUT_USE_INSTALLED_SCANNER: "false",
        ...inputs,
      },
    },
  );
}

function runScan(
  root: string,
  checkout: string,
  base: string,
  expectedExit = 0,
  expectedScanExit = 0,
  extraEnv: Record<string, string> = {},
): void {
  const result = invokeScan(root, checkout, base, extraEnv);
  expect(result.status).toBe(expectedExit);
  if (expectedExit !== 0) {
    expect(result.stderr.toString()).not.toContain("untrusted-executed");
    expect(existsSync(join(checkout, "revet-results.sarif"))).toBe(false);
    expect(existsSync(join(root, "targets"))).toBe(false);
    return;
  }
  expect(readFileSync(join(root, "outputs"), "utf8")).toBe(
    `exit-code=${expectedScanExit}\n`,
  );
  if (expectedScanExit !== 0) {
    expect(existsSync(join(root, "targets"))).toBe(false);
    return;
  }
  const report = JSON.parse(
    readFileSync(join(checkout, "revet-results.sarif"), "utf8"),
  );
  expect(report.complete).toBe(true);
  expect(existsSync(join(checkout, "untrusted-executed"))).toBe(false);
  expect(report.findings).toEqual([]);
  expect(
    readFileSync(join(root, "targets"), "utf8").trim().split("\n"),
  ).toEqual(["scan", "--sarif", "--quiet", "feature.ts"]);
}
