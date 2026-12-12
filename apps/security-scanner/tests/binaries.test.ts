import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  binaryPath,
  downloadBinary,
  PINNED_BINARIES,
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

describe("alternative scanner downloads", () => {
  test("pins native release assets for supported hosts", () => {
    for (const tool of ["kingfisher", "trufflehog", "bearer"]) {
      for (const key of [
        "darwin-arm64",
        "darwin-x64",
        "linux-arm64",
        "linux-x64",
      ]) {
        const spec = PINNED_BINARIES[tool]?.[key];
        expect(spec?.tool).toBe(tool);
        expect(spec?.sha256).toMatch(/^[a-f0-9]{64}$/);
        expect(spec?.url).toStartWith("https://github.com/");
      }
    }
  });

  test("installs and resolves managed Codex Security without reinstalling a verified cache", async () => {
    const root = await tmp();
    const cache = join(root, "bun-revet-scanner");
    let calls = 0;
    let invocation: string[] = [];
    const options = {
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      runInstaller: async (argv: string[]) => {
        calls++;
        invocation = argv;
        const target = join(
          cache,
          "bin",
          "codex-security",
          "0.13.0",
          "node_modules",
          "@openai",
          "codex-security",
          "bin",
          "codex-security.mjs",
        );
        await mkdir(dirname(target), { recursive: true });
        await Bun.write(target, "codex-security executable");
        return 0;
      },
    };
    const first = await downloadBinary("codex-security", options);
    expect(invocation).toContain("--ignore-scripts");
    expect(
      JSON.parse(
        await readFile(
          join(cache, "bin", "codex-security", "0.13.0", "package.json"),
          "utf8",
        ),
      ).dependencies["@openai/codex-security"],
    ).toBe("0.13.0");
    expect(
      binaryPath("codex-security", { XDG_CACHE_HOME: root }, "linux", "x64"),
    ).toBe(first);
    expect(await downloadBinary("codex-security", options)).toBe(first);
    expect(calls).toBe(1);
    await Bun.write(first, "tampered");
    expect(
      binaryPath("codex-security", { XDG_CACHE_HOME: root }, "linux", "x64"),
    ).toBeUndefined();
    await downloadBinary("codex-security", options);
    expect(calls).toBe(2);
  });

  test("installs Semgrep through pinned uv and a managed Python", async () => {
    const root = await tmp();
    const cache = join(root, "bun-revet-scanner");
    const archive = Buffer.from("verified uv archive");
    let invocation: string[] = [];
    let environment: Record<string, string | undefined> = {};
    const target = await downloadBinary("semgrep", {
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      expectedSha256: sha256(archive),
      fetch: async () => new Response(archive),
      extract: async (_bytes, dir) => {
        await Bun.write(join(dir, "uv"), "uv executable");
      },
      runInstaller: async (argv, env) => {
        invocation = argv;
        environment = env;
        await Bun.write(
          join(cache, "bin", "semgrep", "1.188.0", "semgrep"),
          "semgrep executable",
        );
        return 0;
      },
    });
    expect(invocation).toContain("semgrep==1.188.0");
    expect(invocation).toContain("--managed-python");
    expect(environment.UV_TOOL_BIN_DIR).toBe(dirname(target));
    expect(
      binaryPath("semgrep", { XDG_CACHE_HOME: root }, "linux", "x64"),
    ).toBe(target);
  });

  test("fails closed when a managed installer does not produce its executable", async () => {
    const root = await tmp();
    await expect(
      downloadBinary("codex-security", {
        cacheDir: root,
        platform: "linux",
        arch: "x64",
        runInstaller: async () => 0,
      }),
    ).rejects.toThrow("Failed to install codex-security");
  });
});

describe("binaryPath", () => {
  test("returns undefined when the binary is not downloaded", () => {
    expect(
      binaryPath("betterleaks", { HOME: "/home/u" }, "linux"),
    ).toBeUndefined();
  });
  test("resolves cache locations via XDG, macOS, and Windows defaults", async () => {
    async function seed(
      cacheRoot: string,
      platformKey: string,
      binaryName: string,
    ): Promise<string> {
      const dir = join(cacheRoot, "bin", "betterleaks", "1.10.1");
      await mkdir(dir, { recursive: true });
      const target = join(dir, binaryName);
      const content = Buffer.from("cached-binary");
      await Bun.write(target, content);
      const specSha = PINNED_BINARIES.betterleaks?.[platformKey]?.sha256;
      expect(specSha).toBeString();
      await Bun.write(`${target}.sha256`, `${sha256(content)}\n${specSha}\n`);
      return target;
    }
    // XDG_CACHE_HOME wins on linux.
    const xdg = await tmp();
    const xdgTarget = await seed(
      join(xdg, "bun-revet-scanner"),
      "linux-x64",
      "betterleaks",
    );
    expect(
      binaryPath(
        "betterleaks",
        { HOME: "/home/u", XDG_CACHE_HOME: xdg },
        "linux",
        "x64",
      ),
    ).toBe(xdgTarget);
    // macOS default is ~/Library/Caches/bun-revet-scanner.
    const home = await tmp();
    const darwinTarget = await seed(
      join(home, "Library", "Caches", "bun-revet-scanner"),
      "darwin-x64",
      "betterleaks",
    );
    expect(binaryPath("betterleaks", { HOME: home }, "darwin", "x64")).toBe(
      darwinTarget,
    );
    // Windows default is %LOCALAPPDATA%/bun-revet-scanner. With a relative
    // LOCALAPPDATA the win32-joined candidate is a single backslash-named
    // file on POSIX hosts; clean it up afterwards.
    const winCandidate =
      "cache-root\\bun-revet-scanner\\bin\\betterleaks\\1.10.1\\betterleaks.exe";
    try {
      const content = Buffer.from("cached-binary");
      // Bun.write does not create parent directories; on Windows the
      // backslash candidate is a real nested path. On POSIX it is a
      // single file in "." and mkdir of "." is a no-op.
      await mkdir(dirname(winCandidate), { recursive: true });
      await Bun.write(winCandidate, content);
      const specSha = PINNED_BINARIES.betterleaks?.["win32-x64"]?.sha256;
      expect(specSha).toBeString();
      await Bun.write(
        `${winCandidate}.sha256`,
        `${sha256(content)}\n${specSha}\n`,
      );
      expect(
        binaryPath(
          "betterleaks",
          { LOCALAPPDATA: "cache-root" },
          "win32",
          "x64",
        ),
      ).toBe(winCandidate);
    } finally {
      await rm(winCandidate, { force: true });
      await rm(`${winCandidate}.sha256`, { force: true });
      await rm("cache-root", { recursive: true, force: true });
    }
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
    // Single-line sidecar (binary hash only, no archive line) is not
    // trusted: only the two-line sidecar binds the binary to a verified
    // archive checksum.
    await Bun.write(`${target}.sha256`, `${sha256(content)}\n`);
    expect(
      binaryPath("betterleaks", { HOME: home }, "linux", "x64"),
    ).toBeUndefined();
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
    // Raw binaries verify by direct hash; no sidecar is ever recorded.
    expect(existsSync(`${target}.sha256`)).toBe(false);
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

describe("directory-seeded cache recovery", () => {
  function archiveOptions(
    cache: string,
    payload: Buffer<ArrayBuffer>,
    counter: { fetches: number },
  ) {
    return {
      fetch: async () => {
        counter.fetches++;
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
  }

  async function expectExecutableFile(path: string, payload: Buffer) {
    const info = await stat(path);
    expect(info.isFile()).toBe(true);
    if (process.platform !== "win32") expect(info.mode & 0o111).not.toBe(0);
    expect((await readFile(path)).equals(payload)).toBe(true);
  }

  test("re-downloads when the cached target is a directory", async () => {
    const cache = await tmp();
    const dir = join(cache, "bin", "betterleaks", "1.10.1");
    const target = join(dir, "betterleaks");
    await mkdir(join(target, "nested"), { recursive: true });
    await Bun.write(join(target, "nested", "junk"), "seeded");
    // Real archive + default extraction: rename onto the seeded directory
    // must not throw EISDIR.
    const payload = await tarGzOf("betterleaks", "recovered-binary");
    const path = await downloadBinary("betterleaks", {
      fetch: async () => new Response(payload, { status: 200 }),
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      expectedSha256: sha256(payload),
    });
    expect(path).toBe(target);
    await expectExecutableFile(path, Buffer.from("recovered-binary"));
  });

  test("re-downloads when the sidecar is a directory and the target is unverifiable", async () => {
    const cache = await tmp();
    const dir = join(cache, "bin", "betterleaks", "1.10.1");
    await mkdir(dir, { recursive: true });
    const target = join(dir, "betterleaks");
    await Bun.write(target, "unverified-seed");
    await mkdir(join(`${target}.sha256`, "nested"), { recursive: true });
    await Bun.write(join(`${target}.sha256`, "nested", "junk"), "seeded");
    const payload = Buffer.from("fresh-binary");
    const counter = { fetches: 0 };
    const path = await downloadBinary(
      "betterleaks",
      archiveOptions(cache, payload, counter),
    );
    expect(counter.fetches).toBe(1);
    expect(path).toBe(target);
    await expectExecutableFile(path, payload);
    expect((await stat(`${target}.sha256`)).isFile()).toBe(true);
    expect(await readFile(`${target}.sha256`, "utf8")).toContain(
      sha256(payload),
    );
  });

  test("re-downloads a raw binary when both target and sidecar are directories", async () => {
    const cache = await tmp();
    const dir = join(cache, "bin", "opengrep", "1.33.1");
    const target = join(dir, "opengrep");
    await mkdir(join(target, "nested"), { recursive: true });
    await Bun.write(join(target, "nested", "junk"), "seeded");
    await mkdir(join(`${target}.sha256`, "nested"), { recursive: true });
    await Bun.write(join(`${target}.sha256`, "nested", "junk"), "seeded");
    const payload = Buffer.from("good-raw-recovered");
    const counter = { fetches: 0 };
    const path = await downloadBinary("opengrep", {
      fetch: async () => {
        counter.fetches++;
        return new Response(payload, { status: 200 });
      },
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      expectedSha256: sha256(payload),
    });
    expect(counter.fetches).toBe(1);
    expect(path).toBe(target);
    await expectExecutableFile(path, payload);
    // Seeded sidecar directory is cleared and not recreated for raw.
    expect(existsSync(`${target}.sha256`)).toBe(false);
  });

  test("replaces an orphan sidecar directory when no target is cached", async () => {
    const cache = await tmp();
    const dir = join(cache, "bin", "betterleaks", "1.10.1");
    const target = join(dir, "betterleaks");
    await mkdir(join(`${target}.sha256`, "nested"), { recursive: true });
    await Bun.write(join(`${target}.sha256`, "nested", "junk"), "seeded");
    const payload = Buffer.from("fresh-binary");
    const counter = { fetches: 0 };
    const path = await downloadBinary(
      "betterleaks",
      archiveOptions(cache, payload, counter),
    );
    expect(counter.fetches).toBe(1);
    await expectExecutableFile(path, payload);
    expect((await stat(`${target}.sha256`)).isFile()).toBe(true);
    expect(await readFile(`${target}.sha256`, "utf8")).toContain(
      sha256(payload),
    );
  });

  test("repairs a directory sidecar on a directly verified archive hit without refetching", async () => {
    const cache = await tmp();
    const dir = join(cache, "bin", "betterleaks", "1.10.1");
    await mkdir(dir, { recursive: true });
    const target = join(dir, "betterleaks");
    const content = Buffer.from("direct-hash-cached");
    await Bun.write(target, content);
    await mkdir(join(`${target}.sha256`, "nested"), { recursive: true });
    await Bun.write(join(`${target}.sha256`, "nested", "junk"), "seeded");
    const counter = { fetches: 0 };
    const path = await downloadBinary("betterleaks", {
      fetch: async () => {
        counter.fetches++;
        return new Response(content, { status: 200 });
      },
      cacheDir: cache,
      platform: "linux",
      arch: "x64",
      expectedSha256: sha256(content),
    });
    expect(path).toBe(target);
    expect(counter.fetches).toBe(0);
    await expectExecutableFile(path, content);
    expect((await stat(`${target}.sha256`)).isFile()).toBe(true);
    expect(await readFile(`${target}.sha256`, "utf8")).toContain(
      sha256(content),
    );
  });

  test("binaryPath returns undefined, not a throw, for directory target or sidecar", async () => {
    const home = await tmp();
    const dir = join(
      home,
      ".cache",
      "bun-revet-scanner",
      "bin",
      "betterleaks",
      "1.10.1",
    );
    const target = join(dir, "betterleaks");
    await mkdir(target, { recursive: true });
    expect(
      binaryPath("betterleaks", { HOME: home }, "linux", "x64"),
    ).toBeUndefined();
    await rm(target, { recursive: true });
    await Bun.write(target, "no-verifiable-sidecar");
    await mkdir(`${target}.sha256`, { recursive: true });
    expect(
      binaryPath("betterleaks", { HOME: home }, "linux", "x64"),
    ).toBeUndefined();
  });

  test("re-downloads when the cache version path is a file, not a directory", async () => {
    const cache = await tmp();
    const parent = join(cache, "bin", "betterleaks");
    await mkdir(parent, { recursive: true });
    await Bun.write(join(parent, "1.10.1"), "not-a-directory");
    const payload = Buffer.from("fresh-binary");
    const counter = { fetches: 0 };
    const path = await downloadBinary(
      "betterleaks",
      archiveOptions(cache, payload, counter),
    );
    expect(counter.fetches).toBe(1);
    await expectExecutableFile(path, payload);
  });
});

describe("unsupported platform/arch", () => {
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
