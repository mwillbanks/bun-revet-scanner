import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadBinary, PINNED_BINARIES } from "../src/binaries.ts";

function project(): string {
  return mkdtempSync(join(tmpdir(), "revet-bin-int-"));
}

describe("pinned binary downloads", () => {
  test("downloads, verifies, and runs the real betterleaks binary", async () => {
    const root = project();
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

  test("downloads, verifies, and runs the real opengrep binary", async () => {
    const root = project();
    const platform = process.platform;
    const arch = process.arch;
    const key =
      platform === "win32"
        ? `win32-${arch === "arm64" ? "arm64" : "x64"}`
        : `${platform}-${arch === "arm64" ? "arm64" : "x64"}`;
    const spec = PINNED_BINARIES.opengrep?.[key];
    if (!spec) return;
    const path = await downloadBinary("opengrep", {
      cacheDir: root,
      platform,
      arch,
    });
    expect(path).toBe(
      join(
        root,
        "bin",
        "opengrep",
        spec.version,
        platform === "win32" ? "opengrep.exe" : "opengrep",
      ),
    );
    const proc = Bun.spawnSync([path, "--version"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(proc.exitCode).toBe(0);
    const cached = await downloadBinary("opengrep", {
      cacheDir: root,
      platform,
      arch,
    });
    expect(cached).toBe(path);
  }, 120_000);
});
