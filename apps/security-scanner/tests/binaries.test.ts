import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { binaryPath, cacheDir, downloadBinary } from "../src/binaries.ts";
import { mkdir } from "node:fs/promises";

const tmpRoots: string[] = [];
async function tmp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "revet-bin-"));
  tmpRoots.push(dir);
  return dir;
}
afterEach(async () => {
  for (const dir of tmpRoots.splice(0))
    await rm(dir, { recursive: true, force: true });
});

function sha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

describe("cacheDir", () => {
  test("linux default is ~/.cache/bun-revet-scanner", () => {
    expect(cacheDir({ HOME: "/home/u" }, "linux")).toBe(
      "/home/u/.cache/bun-revet-scanner",
    );
  });
  test("linux respects XDG_CACHE_HOME", () => {
    expect(cacheDir({ HOME: "/home/u", XDG_CACHE_HOME: "/xdg" }, "linux")).toBe(
      "/xdg/bun-revet-scanner",
    );
  });
  test("macos default is ~/Library/Caches/bun-revet-scanner", () => {
    expect(cacheDir({ HOME: "/Users/u" }, "darwin")).toBe(
      "/Users/u/Library/Caches/bun-revet-scanner",
    );
  });
  test("macos respects XDG_CACHE_HOME", () => {
    expect(
      cacheDir({ HOME: "/Users/u", XDG_CACHE_HOME: "/xdg" }, "darwin"),
    ).toBe("/xdg/bun-revet-scanner");
  });
  test("windows default is %LOCALAPPDATA%/bun-revet-scanner", () => {
    expect(
      cacheDir({ LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }, "win32"),
    ).toBe("C:\\Users\\u\\AppData\\Local\\bun-revet-scanner");
  });
  test("windows respects XDG_CACHE_HOME", () => {
    expect(
      cacheDir(
        {
          LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local",
          XDG_CACHE_HOME: "D:\\cache",
        },
        "win32",
      ),
    ).toBe("D:\\cache\\bun-revet-scanner");
  });
});

describe("binaryPath", () => {
  test("returns undefined when the binary is not downloaded", () => {
    expect(
      binaryPath("betterleaks", { HOME: "/home/u" }, "linux"),
    ).toBeUndefined();
  });
});

describe("downloadBinary", () => {
  test("downloads, verifies sha256, and returns the path", async () => {
    const cache = await tmp();
    const payload = Buffer.from("fake-binary-bytes");
    const path = await downloadBinary("betterleaks", {
      fetch: async () => new Response(payload, { status: 200 }),
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      expectedSha256: sha256(payload),
      extract: async (archive, destDir) => {
        await mkdir(destDir, { recursive: true });
        await Bun.write(join(destDir, "betterleaks"), archive);
      },
    });
    expect(path).toBe(
      join(cache, "bin", "betterleaks", "1.10.1", "betterleaks"),
    );
    const info = await stat(path);
    expect(info.isFile()).toBe(true);
    const content = await readFile(path);
    expect(content.equals(payload)).toBe(true);
  });

  test("throws when the sha256 does not match", async () => {
    const cache = await tmp();
    await expect(
      downloadBinary("betterleaks", {
        fetch: async () => new Response("tampered-bytes", { status: 200 }),
        cacheDir: cache,
        platform: "linux",
        arch: "x64",
        expectedSha256: "deadbeef",
      }),
    ).rejects.toThrow(/sha256|checksum/i);
  });

  test("throws when the tool has no pinned spec for this platform", async () => {
    const cache = await tmp();
    await expect(
      downloadBinary("nonexistent-tool", {
        fetch: async () => new Response("x", { status: 200 }),
        cacheDir: cache,
        platform: "linux",
        arch: "x64",
      }),
    ).rejects.toThrow(/pinned|spec|unknown/i);
  });
});
