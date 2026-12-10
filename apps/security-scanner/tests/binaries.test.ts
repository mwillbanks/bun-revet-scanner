import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  binaryPath,
  cacheDir,
  detectArchiveFormat,
  downloadBinary,
  PINNED_BINARIES,
  platformArch,
} from "../src/binaries.ts";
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

// Build a tar.gz holding exactly one named member. The archive lives
// outside the source tree and the member is named explicitly: archiving
// "." with the output inside the tree makes GNU tar fail on Linux
// ("file changed as we read it", exit 1).
async function tarGzOf(member: string, content: string) {
  const root = await tmp();
  const work = join(root, "work");
  await mkdir(join(work, ...member.split("/").slice(0, -1)), {
    recursive: true,
  });
  await Bun.write(join(work, member), content);
  const tar = Bun.which("tar");
  expect(tar).not.toBeNull();
  const proc = Bun.spawnSync(
    [tar!, "-czf", join(root, "archive.tar.gz"), "-C", work, member],
    { stdout: "ignore", stderr: "ignore" },
  );
  expect(proc.exitCode).toBe(0);
  return readFile(join(root, "archive.tar.gz"));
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
  test("returns a cached archive binary only when its sidecar verifies", async () => {
    const home = await tmp();
    const dir = join(
      home,
      ".cache",
      "bun-revet-scanner",
      "bin",
      "betterleaks",
      "1.10.1",
    );
    await mkdir(dir, { recursive: true });
    const target = join(dir, "betterleaks");
    const content = Buffer.from("extracted-binary");
    await Bun.write(target, content);
    const specSha = PINNED_BINARIES.betterleaks?.["linux-x64"]?.sha256;
    expect(specSha).toBeString();
    await Bun.write(`${target}.sha256`, `${sha256(content)}\n${specSha}\n`);
    expect(binaryPath("betterleaks", { HOME: home }, "linux", "x64")).toBe(
      target,
    );
    // Legacy single-line sidecar (binary hash only) also verifies.
    await Bun.write(`${target}.sha256`, `${sha256(content)}\n`);
    expect(binaryPath("betterleaks", { HOME: home }, "linux", "x64")).toBe(
      target,
    );
    await Bun.write(target, "tampered");
    expect(
      binaryPath("betterleaks", { HOME: home }, "linux", "x64"),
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

describe("defaultExtract", () => {
  test("extracts a real tar.gz archive and finds the binary", async () => {
    const cache = await tmp();
    const payload = await tarGzOf("nested/betterleaks", "fake-binary-bytes");
    const path = await downloadBinary("betterleaks", {
      fetch: async () => new Response(payload, { status: 200 }),
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      expectedSha256: sha256(payload),
    });
    expect(path).toBe(
      join(cache, "bin", "betterleaks", "1.10.1", "betterleaks"),
    );
    const content = await readFile(path);
    expect(content.equals(Buffer.from("fake-binary-bytes"))).toBe(true);
  });

  test("throws when the binary is not found in the archive", async () => {
    const cache = await tmp();
    const payload = await tarGzOf("unrelated.txt", "hello");
    await expect(
      downloadBinary("betterleaks", {
        fetch: async () => new Response(payload, { status: 200 }),
        cacheDir: cache,
        platform: "linux",
        arch: "x64",
        expectedSha256: sha256(payload),
      }),
    ).rejects.toThrow(/not found/i);
  });
});

describe("downloadBinary error paths", () => {
  test("throws when the download fails", async () => {
    const cache = await tmp();
    await expect(
      downloadBinary("betterleaks", {
        fetch: async () => new Response("nope", { status: 404 }),
        cacheDir: cache,
        platform: "linux",
        arch: "x64",
        expectedSha256: "x",
      }),
    ).rejects.toThrow(/Failed to download/);
  });

  test("returns the cached path when the raw binary verifies against the sha256", async () => {
    const cache = await tmp();
    const dir = join(cache, "bin", "opengrep", "1.33.1");
    await mkdir(dir, { recursive: true });
    const target = join(dir, "opengrep");
    await Bun.write(target, "cached");
    const path = await downloadBinary("opengrep", {
      fetch: async () => {
        throw new Error("fetch should not be called");
      },
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      expectedSha256: sha256(Buffer.from("cached")),
    });
    expect(path).toBe(target);
  });

  test("returns a cached archive binary verified by direct hash and records its sidecar", async () => {
    const cache = await tmp();
    const dir = join(cache, "bin", "betterleaks", "1.10.1");
    await mkdir(dir, { recursive: true });
    const target = join(dir, "betterleaks");
    const content = Buffer.from("direct-hash-cached");
    await Bun.write(target, content);
    const path = await downloadBinary("betterleaks", {
      fetch: async () => {
        throw new Error("fetch should not be called");
      },
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      expectedSha256: sha256(content),
    });
    expect(path).toBe(target);
    const sidecar = await readFile(`${target}.sha256`, "utf8");
    expect(sidecar).toContain(sha256(content));
  });

  test("binaryPath rejects a directory or sidecar-less archive cache entry", async () => {
    const home = await tmp();
    const dir = join(
      home,
      ".cache",
      "bun-revet-scanner",
      "bin",
      "betterleaks",
      "1.10.1",
    );
    await mkdir(join(dir, "betterleaks"), { recursive: true });
    expect(
      binaryPath("betterleaks", { HOME: home }, "linux", "x64"),
    ).toBeUndefined();
    await rm(join(dir, "betterleaks"), { recursive: true });
    await Bun.write(join(dir, "betterleaks"), "no-sidecar");
    expect(
      binaryPath("betterleaks", { HOME: home }, "linux", "x64"),
    ).toBeUndefined();
  });

  test("re-downloads a cached archive binary with no verifiable integrity record", async () => {
    const cache = await tmp();
    const dir = join(cache, "bin", "betterleaks", "1.10.1");
    await mkdir(dir, { recursive: true });
    const target = join(dir, "betterleaks");
    await Bun.write(target, "unverified-seed");
    const payload = Buffer.from("fresh-binary");
    let fetches = 0;
    const path = await downloadBinary("betterleaks", {
      fetch: async () => {
        fetches++;
        return new Response(payload, { status: 200 });
      },
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      expectedSha256: sha256(payload),
      extract: async (archive, destDir) => {
        await mkdir(destDir, { recursive: true });
        await Bun.write(join(destDir, "betterleaks"), archive);
      },
    });
    expect(fetches).toBe(1);
    expect(path).toBe(target);
    expect((await readFile(target)).equals(payload)).toBe(true);
  });

  test("re-downloads a tampered cached binary, then trusts the verified replacement", async () => {
    const cache = await tmp();
    const payload = Buffer.from("good-binary");
    let fetches = 0;
    const options = {
      fetch: async () => {
        fetches++;
        return new Response(payload, { status: 200 });
      },
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      expectedSha256: sha256(payload),
      extract: async (archive: Buffer, destDir: string) => {
        await mkdir(destDir, { recursive: true });
        await Bun.write(join(destDir, "betterleaks"), archive);
      },
    };
    const first = await downloadBinary("betterleaks", options);
    expect(fetches).toBe(1);
    await Bun.write(first, "tampered");
    const second = await downloadBinary("betterleaks", options);
    expect(fetches).toBe(2);
    expect((await readFile(second)).equals(payload)).toBe(true);
    const third = await downloadBinary("betterleaks", options);
    expect(fetches).toBe(2);
    expect(third).toBe(second);
  });

  test("rejects a tampered raw cached binary and downloads a verified replacement", async () => {
    const cache = await tmp();
    const dir = join(cache, "bin", "opengrep", "1.33.1");
    await mkdir(dir, { recursive: true });
    const target = join(dir, "opengrep");
    await Bun.write(target, "tampered");
    const payload = Buffer.from("good-raw");
    const path = await downloadBinary("opengrep", {
      fetch: async () => new Response(payload, { status: 200 }),
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      expectedSha256: sha256(payload),
    });
    expect(path).toBe(target);
    expect((await readFile(target)).equals(payload)).toBe(true);
  });

  test("throws when the archive cannot be extracted", async () => {
    const cache = await tmp();
    const payload = Buffer.from("this is not a tar archive");
    await expect(
      downloadBinary("betterleaks", {
        fetch: async () => new Response(payload, { status: 200 }),
        cacheDir: cache,
        platform: "linux",
        arch: "x64",
        expectedSha256: sha256(payload),
      }),
    ).rejects.toThrow(/extract/i);
  });

  test("throws when the binary is not found after extraction", async () => {
    const cache = await tmp();
    const payload = Buffer.from("payload");
    await expect(
      downloadBinary("betterleaks", {
        fetch: async () => new Response(payload, { status: 200 }),
        cacheDir: cache,
        platform: "linux",
        arch: "x64",
        expectedSha256: sha256(payload),
        extract: async (_archive, destDir) => {
          await mkdir(destDir, { recursive: true });
        },
      }),
    ).rejects.toThrow(/not found after extraction/i);
  });
});

describe("platformArch", () => {
  test("maps only supported platform/arch combinations", () => {
    expect(platformArch("linux", "x64")).toBe("linux-x64");
    expect(platformArch("linux", "arm64")).toBe("linux-arm64");
    expect(platformArch("darwin", "arm64")).toBe("darwin-arm64");
    expect(platformArch("win32", "x64")).toBe("win32-x64");
    expect(platformArch("win32", "arm64")).toBe("win32-arm64");
  });
  test("returns undefined for unsupported platforms and architectures", () => {
    expect(platformArch("freebsd", "x64")).toBeUndefined();
    expect(platformArch("linux", "ia32")).toBeUndefined();
    expect(platformArch("linux", "arm")).toBeUndefined();
    expect(platformArch("aix", "arm64")).toBeUndefined();
  });
  test("binaryPath is undefined on unsupported hosts", () => {
    expect(
      binaryPath("betterleaks", { HOME: "/home/u" }, "freebsd", "x64"),
    ).toBeUndefined();
    expect(
      binaryPath("betterleaks", { HOME: "/home/u" }, "linux", "ia32"),
    ).toBeUndefined();
  });
  test("downloadBinary rejects unsupported hosts without fetching", async () => {
    let fetches = 0;
    const fetch = async () => {
      fetches++;
      return new Response("x", { status: 200 });
    };
    await expect(
      downloadBinary("betterleaks", {
        fetch,
        cacheDir: await tmp(),
        platform: "freebsd",
        arch: "x64",
      }),
    ).rejects.toThrow(/No pinned spec/);
    await expect(
      downloadBinary("betterleaks", {
        fetch,
        cacheDir: await tmp(),
        platform: "linux",
        arch: "ia32",
      }),
    ).rejects.toThrow(/No pinned spec/);
    // Supported host combination, but no pinned spec exists for the tool.
    await expect(
      downloadBinary("opengrep", {
        fetch,
        cacheDir: await tmp(),
        platform: "win32",
        arch: "arm64",
      }),
    ).rejects.toThrow(/No pinned spec/);
    expect(fetches).toBe(0);
  });
});

describe("archive formats", () => {
  test("pinned specs record tar.gz, zip, and raw formats", () => {
    expect(PINNED_BINARIES.betterleaks?.["linux-x64"]?.format).toBe("tar.gz");
    expect(PINNED_BINARIES.betterleaks?.["win32-x64"]?.format).toBe("zip");
    expect(PINNED_BINARIES.betterleaks?.["win32-arm64"]?.format).toBe("zip");
    expect(PINNED_BINARIES.opengrep?.["linux-x64"]?.format).toBe("raw");
  });
  test("detectArchiveFormat uses magic bytes, then the spec hint", () => {
    expect(
      detectArchiveFormat(Buffer.from([0x50, 0x4b, 0x03, 0x04]), "tar.gz"),
    ).toBe("zip");
    expect(detectArchiveFormat(Buffer.from([0x1f, 0x8b, 0x08]), "zip")).toBe(
      "tar.gz",
    );
    expect(detectArchiveFormat(Buffer.from("???"), "zip")).toBe("zip");
    expect(detectArchiveFormat(Buffer.from("???"), "tar.gz")).toBe("tar.gz");
    expect(detectArchiveFormat(Buffer.from("???"))).toBe("tar.gz");
    expect(
      detectArchiveFormat(Buffer.from([0x50, 0x4b, 0x05, 0x06]), "tar.gz"),
    ).toBe("zip");
    expect(detectArchiveFormat(Buffer.from([0x50, 0x4b, 0x07, 0x08]))).toBe(
      "zip",
    );
  });
  test("corrupt ZIP bytes fail with a ZIP extraction error", async () => {
    const cache = await tmp();
    const payload = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xde, 0xad]);
    await expect(
      downloadBinary("betterleaks", {
        fetch: async () => new Response(payload, { status: 200 }),
        cacheDir: cache,
        platform: "win32",
        arch: "x64",
        expectedSha256: sha256(payload),
      }),
    ).rejects.toThrow(/ZIP/);
  });
  test("preserves the .exe suffix of a Windows betterleaks member", async () => {
    const cache = await tmp();
    const payload = await tarGzOf("betterleaks.exe", "windows-binary");
    const path = await downloadBinary("betterleaks", {
      fetch: async () => new Response(payload, { status: 200 }),
      cacheDir: cache,
      platform: "win32",
      arch: "x64",
      expectedSha256: sha256(payload),
    });
    expect(path).toBe(
      join(cache, "bin", "betterleaks", "1.10.1", "betterleaks.exe"),
    );
    expect((await readFile(path)).equals(Buffer.from("windows-binary"))).toBe(
      true,
    );
  });
  const hasZipTooling = Boolean(Bun.which("zip")) && Boolean(Bun.which("tar"));
  test.skipIf(!hasZipTooling)(
    "extracts a ZIP archive through the zip-capable path and preserves .exe",
    async () => {
      const root = await tmp();
      const work = join(root, "work");
      await mkdir(work, { recursive: true });
      await Bun.write(join(work, "betterleaks.exe"), "windows-zip-binary");
      const zip = Bun.which("zip");
      const made = Bun.spawnSync(
        [zip!, "-q", join(root, "archive.zip"), "betterleaks.exe"],
        { cwd: work, stdout: "ignore", stderr: "ignore" },
      );
      expect(made.exitCode).toBe(0);
      const payload = await readFile(join(root, "archive.zip"));
      const cache = await tmp();
      const path = await downloadBinary("betterleaks", {
        fetch: async () => new Response(payload, { status: 200 }),
        cacheDir: cache,
        platform: "win32",
        arch: "x64",
        expectedSha256: sha256(payload),
      });
      expect(path).toBe(
        join(cache, "bin", "betterleaks", "1.10.1", "betterleaks.exe"),
      );
      expect(
        (await readFile(path)).equals(Buffer.from("windows-zip-binary")),
      ).toBe(true);
    },
  );
});
