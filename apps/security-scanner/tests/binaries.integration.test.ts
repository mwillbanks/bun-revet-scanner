import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { downloadBinary, PINNED_BINARIES } from "../src/binaries.ts";

function project() {
  return mkdtempDisposableSync(join(tmpdir(), "revet-bin-int-"));
}

describe("pinned binary downloads", () => {
  test("downloads, verifies, and runs the real betterleaks binary", async () => {
    using projectDir = project();
    const root = projectDir.path;
    const platform = process.platform;
    const arch = process.arch;
    const key =
      platform === "win32"
        ? `win32-${arch === "arm64" ? "arm64" : "x64"}`
        : `${platform}-${arch === "arm64" ? "arm64" : "x64"}`;
    const spec = PINNED_BINARIES.betterleaks?.[key];
    if (!spec) return;
    const path = await downloadBinary("betterleaks", {
      cacheDir: root,
      platform,
      arch,
    });
    expect(path).toBe(
      join(
        root,
        "bin",
        "betterleaks",
        spec.version,
        platform === "win32" ? "betterleaks.exe" : "betterleaks",
      ),
    );
    const proc = Bun.spawnSync([path, "--version"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(proc.exitCode).toBe(0);
    // Second call must integrity-verify the cached (extracted) binary and
    // return the same path rather than trusting the cache entry blindly.
    const cached = await downloadBinary("betterleaks", {
      cacheDir: root,
      platform,
      arch,
    });
    expect(cached).toBe(path);
  }, 120_000);

  test("downloads, verifies, and scans with the pinned OpenGrep in a restricted home", async () => {
    using projectDir = project();
    const root = projectDir.path;
    const platform = process.platform;
    const arch = process.arch;
    const key =
      platform === "win32"
        ? `win32-${arch === "arm64" ? "arm64" : "x64"}`
        : `${platform}-${arch === "arm64" ? "arm64" : "x64"}`;
    const spec = PINNED_BINARIES.opengrep?.[key];
    if (!spec) return;
    const home = join(root, "home");
    const repo = join(root, "repo");
    const cache = join(root, "cache");
    mkdirSync(home);
    mkdirSync(repo);
    // A file at the state-directory path reproduces a home where OpenGrep
    // cannot open its default log, even when the test runner is privileged.
    writeFileSync(join(home, ".opengrep"), "");
    writeFileSync(join(repo, "app.ts"), 'export const greeting = "revet";\n');
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      XDG_CACHE_HOME: cache,
      SEMGREP_LOG_FILE: undefined,
      SEMGREP_SETTINGS_FILE: undefined,
    };
    const cacheDir = join(cache, "bun-revet-scanner");
    const options = { cacheDir, platform, arch };
    const path = await downloadBinary("opengrep", options);
    expect(path).toBe(
      join(
        cacheDir,
        "bin",
        "opengrep",
        spec.version,
        platform === "win32" ? "opengrep.exe" : "opengrep",
      ),
    );
    const version = Bun.spawnSync([path, "--version"], {
      env: { ...env, SEMGREP_LOG_FILE: join(root, "version.log") },
      stdout: "pipe",
      stderr: "pipe",
    });
    const startupErrors = version.stderr.toString();
    expect(
      version.exitCode,
      `OpenGrep startup failure markers: ${startupErrors.match(/PermissionError|FileNotFoundError|OSError|failed to extract|No space left|access is denied|long file name|No such file|error [0-9]+|temp directory/gi)?.join(", ") || "none"}`,
    ).toBe(0);
    expect(version.stdout.toString().trim()).toBe(spec.version);
    expect(await downloadBinary("opengrep", options)).toBe(path);

    const started = performance.now();
    const scan = Bun.spawn(
      [
        process.execPath,
        resolve(import.meta.dirname, "../src/cli.ts"),
        "scan",
        "--kind",
        "code",
        "--files",
        "app.ts",
        "--format",
        "sarif",
      ],
      { cwd: repo, env, stdout: "pipe", stderr: "pipe" },
    );
    const [output, exitCode] = await Promise.all([
      new Response(scan.stdout).text(),
      scan.exited,
    ]);
    expect(
      exitCode,
      `Revet code scan exited after ${Math.round(performance.now() - started)}ms`,
    ).toBe(0);
    expect(JSON.parse(output)).toMatchObject({
      version: "2.1.0",
      runs: [{ tool: { driver: { name: "opengrep" } }, results: [] }],
    });
  }, 120_000);
});
