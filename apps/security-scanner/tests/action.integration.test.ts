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

function fixture(shallow: boolean): { root: string; checkout: string } {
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

function runScan(
  root: string,
  checkout: string,
  base: string,
  expectedExit = 0,
  expectedScanExit = 0,
  extraEnv: Record<string, string> = {},
): void {
  const output = join(root, "outputs");
  const result = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-eo", "pipefail", "-c", scanScript],
    {
      cwd: checkout,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10000,
      env: {
        ...process.env,
        ...extraEnv,
        PATH: `${join(root, "bin")}:${process.env.PATH}`,
        XDG_CACHE_HOME: join(root, "cache"),
        TARGET_LOG: join(root, "targets"),
        GITHUB_WORKSPACE: checkout,
        GITHUB_ACTION_PATH: actionRoot,
        GITHUB_OUTPUT: output,
        INPUT_KIND: "code",
        INPUT_BASE: base,
        INPUT_FORMAT: "json",
        INPUT_FAIL_ON_FINDINGS: "true",
        INPUT_DOWNLOAD_BINARIES: "false",
        INPUT_ANNOTATE: "false",
      },
    },
  );
  expect(result.status).toBe(expectedExit);
  if (expectedExit !== 0) {
    expect(result.stderr.toString()).not.toContain("untrusted-executed");
    expect(existsSync(join(checkout, "revet-results.sarif"))).toBe(false);
    expect(existsSync(join(root, "targets"))).toBe(false);
    return;
  }
  expect(readFileSync(output, "utf8")).toBe(`exit-code=${expectedScanExit}\n`);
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
