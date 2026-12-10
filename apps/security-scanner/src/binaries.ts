import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm } from "node:fs/promises";
import { join, posix, win32 } from "node:path";
import { homedir } from "node:os";

function joinFor(platform: string, ...parts: string[]): string {
  return (platform === "win32" ? win32 : posix).join(...parts);
}

export type ArchiveFormat = "tar.gz" | "zip";
export type BinaryFormat = ArchiveFormat | "raw";

export interface BinarySpec {
  tool: string;
  version: string;
  url: string;
  sha256: string;
  format: BinaryFormat;
}

/**
 * Identify an archive as ZIP or tar.gz from magic bytes (PK\x03\x04 for
 * ZIP, 1f 8b for gzip). Returns undefined when the leading bytes are not
 * decisive; the caller then falls back to the pinned spec format.
 */
function detectArchiveFormat(bytes: Uint8Array): ArchiveFormat | undefined {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  )
    return "zip";
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b)
    return "tar.gz";
  return undefined;
}

/**
 * Pinned releases for the supported tools. Only platforms we have verified
 * checksums for are listed; other platforms must use a user-installed binary
 * from PATH.
 */
export const PINNED_BINARIES: Record<string, Record<string, BinarySpec>> = {
  betterleaks: {
    "linux-x64": {
      tool: "betterleaks",
      version: "1.10.1",
      url: "https://github.com/betterleaks/betterleaks/releases/download/v1.10.1/betterleaks_1.10.1_linux_x64.tar.gz",
      sha256:
        "c174b42d7aa60caf58c0c3e555c0e4bed01fe6b0d99a412bce777b5af4ce913e",
      format: "tar.gz",
    },
    "linux-arm64": {
      tool: "betterleaks",
      version: "1.10.1",
      url: "https://github.com/betterleaks/betterleaks/releases/download/v1.10.1/betterleaks_1.10.1_linux_arm64.tar.gz",
      sha256:
        "62a63199f9f61a6b5e5a6f58f048493db20fbc8c770014f4d903a4d97886e1bf",
      format: "tar.gz",
    },
    "darwin-x64": {
      tool: "betterleaks",
      version: "1.10.1",
      url: "https://github.com/betterleaks/betterleaks/releases/download/v1.10.1/betterleaks_1.10.1_darwin_x64.tar.gz",
      sha256:
        "1ae2e3885d161918d8ad2e911e205e73f0d9ffba52c85b38126586c52d355ef4",
      format: "tar.gz",
    },
    "darwin-arm64": {
      tool: "betterleaks",
      version: "1.10.1",
      url: "https://github.com/betterleaks/betterleaks/releases/download/v1.10.1/betterleaks_1.10.1_darwin_arm64.tar.gz",
      sha256:
        "ca91eb3b006f15478411f235b5e2712fb15cea74f6701ebadc2364efe0af1403",
      format: "tar.gz",
    },
    "win32-x64": {
      tool: "betterleaks",
      version: "1.10.1",
      url: "https://github.com/betterleaks/betterleaks/releases/download/v1.10.1/betterleaks_1.10.1_windows_x64.zip",
      sha256:
        "53d4b37635a999992fb8e1d79f8215279315cbb3b4139314289b69407e79143d",
      format: "zip",
    },
    "win32-arm64": {
      tool: "betterleaks",
      version: "1.10.1",
      url: "https://github.com/betterleaks/betterleaks/releases/download/v1.10.1/betterleaks_1.10.1_windows_arm64.zip",
      sha256:
        "f93d26dfc7b939f967c74e3f908b44faec1b1cb6ffb29c75c0a1d7e713ab8f70",
      format: "zip",
    },
  },
  opengrep: {
    "linux-x64": {
      tool: "opengrep",
      version: "1.33.1",
      url: "https://github.com/opengrep/opengrep/releases/download/v1.33.1/opengrep_manylinux_x86",
      sha256:
        "46e8133cc490f9f50518061590ce2f6be5a08afaeda034471c0ceda4b3899808",
      format: "raw",
    },
    "linux-arm64": {
      tool: "opengrep",
      version: "1.33.1",
      url: "https://github.com/opengrep/opengrep/releases/download/v1.33.1/opengrep_manylinux_aarch64",
      sha256:
        "d1433f63a90b8bc0b6ad4b498a13b372b856ce9a754a43484ba4920fe2d76dcf",
      format: "raw",
    },
    "darwin-x64": {
      tool: "opengrep",
      version: "1.33.1",
      url: "https://github.com/opengrep/opengrep/releases/download/v1.33.1/opengrep_osx_x86",
      sha256:
        "c3bd18e0d898d44e28419d95dad57c8928bb46ab32889a0ee1f72a87ad9627af",
      format: "raw",
    },
    "darwin-arm64": {
      tool: "opengrep",
      version: "1.33.1",
      url: "https://github.com/opengrep/opengrep/releases/download/v1.33.1/opengrep_osx_arm64",
      sha256:
        "a17c1881bb40e3214266a7a291cf4f2ae3bc56c1715628b5712d2ec816bc3e2d",
      format: "raw",
    },
    "win32-x64": {
      tool: "opengrep",
      version: "1.33.1",
      url: "https://github.com/opengrep/opengrep/releases/download/v1.33.1/opengrep_windows_x86.exe",
      sha256:
        "132e606e071bdd3928286fddc893198a6106a90820d46e21197e0ace1a23e0c1",
      format: "raw",
    },
  },
};

const SUPPORTED_PLATFORMS = new Set(["linux", "darwin", "win32"]);
const SUPPORTED_ARCHES = new Set(["x64", "arm64"]);

/**
 * Map a host platform/arch to a pinned-spec key. Only explicitly supported
 * combinations are mapped; anything else (freebsd, ia32, arm, ...) yields
 * `undefined` so callers fall back to a user-installed binary on PATH
 * instead of downloading an incompatible pinned binary.
 */
function platformArch(platform: string, arch: string): string | undefined {
  if (!SUPPORTED_PLATFORMS.has(platform) || !SUPPORTED_ARCHES.has(arch))
    return undefined;
  return `${platform}-${arch}`;
}

function sidecarPath(target: string): string {
  return `${target}.sha256`;
}

function sha256Of(bytes: Buffer | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Remove a cache path whatever it currently is. Plain `rm(..., { force })`
 * throws EISDIR when a seeded/corrupted target or sidecar is a directory,
 * which would make the cache unrecoverable; recursive removal handles
 * files, directories, and missing paths alike.
 */
async function removeCachePath(path: string): Promise<void> {
  await rm(path, { force: true, recursive: true });
}

/**
 * Create a cache directory, replacing a non-directory at that path (which
 * makes recursive mkdir throw EEXIST/ENOTDIR) so downloads can recover.
 */
async function ensureCacheDir(dir: string): Promise<void> {
  try {
    await mkdir(dir, { recursive: true });
  } catch {
    await removeCachePath(dir);
    await mkdir(dir, { recursive: true });
  }
}

/**
 * A cached archive binary cannot be hashed against the pinned *archive*
 * checksum, so downloads record a two-line sidecar next to the binary:
 * line 1 is the extracted binary's sha256, line 2 the verified archive
 * sha256 it was extracted from. The sidecar detects corruption: a
 * deliberate tamperer who can rewrite the binary can rewrite both lines
 * to match, so it is not protection against a local attacker with write
 * access to the cache.
 */
async function writeSidecar(
  target: string,
  binarySha256: string,
  archiveSha256: string,
): Promise<void> {
  try {
    const sidecar = sidecarPath(target);
    await removeCachePath(sidecar);
    await Bun.write(sidecar, `${binarySha256}\n${archiveSha256}\n`);
  } catch {
    /* the sidecar is best-effort integrity metadata */
  }
}

function sidecarVerifies(
  fileSha256: string,
  sidecarText: string | undefined,
  expectedSha256: string,
): boolean {
  if (sidecarText === undefined) return false;
  const lines = sidecarText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines[0] === fileSha256 && lines[1] === expectedSha256;
}

/**
 * Pure integrity predicate shared by the async and sync cache checks: a
 * cached binary verifies when it hashes directly to the expected checksum,
 * or (archive formats only) when its two-line sidecar binds its hash to
 * the verified archive checksum.
 */
function verified(
  fileSha256: string,
  sidecarText: string | undefined,
  spec: BinarySpec,
  expectedSha256: string,
): boolean {
  return (
    fileSha256 === expectedSha256 ||
    (spec.format !== "raw" &&
      sidecarVerifies(fileSha256, sidecarText, expectedSha256))
  );
}

interface CacheInspection {
  fileSha256: string;
  /** True when the binary itself hashes to the expected checksum. */
  direct: boolean;
}

/** Returns the inspection when the cached binary verifies, else undefined. */
async function inspectCachedBinary(
  target: string,
  spec: BinarySpec,
  expectedSha256: string,
): Promise<CacheInspection | undefined> {
  let bytes: Buffer;
  try {
    bytes = await readFile(target);
  } catch {
    return undefined;
  }
  const fileSha256 = sha256Of(bytes);
  if (verified(fileSha256, undefined, spec, expectedSha256))
    return { fileSha256, direct: fileSha256 === expectedSha256 };
  if (spec.format === "raw") return undefined;
  let sidecarText: string;
  try {
    sidecarText = await readFile(sidecarPath(target), "utf8");
  } catch {
    return undefined;
  }
  return verified(fileSha256, sidecarText, spec, expectedSha256)
    ? { fileSha256, direct: false }
    : undefined;
}

function cachedBinaryVerifiedSync(target: string, spec: BinarySpec): boolean {
  let fileSha256: string;
  try {
    fileSha256 = sha256Of(readFileSync(target));
  } catch {
    return false;
  }
  if (verified(fileSha256, undefined, spec, spec.sha256)) return true;
  if (spec.format === "raw") return false;
  let sidecarText: string;
  try {
    sidecarText = readFileSync(sidecarPath(target), "utf8");
  } catch {
    return false;
  }
  return verified(fileSha256, sidecarText, spec, spec.sha256);
}

function cacheDir(
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
): string {
  const xdg = env.XDG_CACHE_HOME?.trim();
  if (xdg) return joinFor(platform, xdg, "bun-revet-scanner");
  if (platform === "darwin")
    return joinFor(
      platform,
      env.HOME ?? homedir(),
      "Library",
      "Caches",
      "bun-revet-scanner",
    );
  if (platform === "win32")
    return joinFor(
      platform,
      env.LOCALAPPDATA ?? env.HOME ?? ".",
      "bun-revet-scanner",
    );
  return joinFor(
    platform,
    env.HOME ?? homedir(),
    ".cache",
    "bun-revet-scanner",
  );
}

export function binaryPath(
  tool: string,
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
  arch: string = process.arch,
): string | undefined {
  const key = platformArch(platform, arch);
  const spec = key ? PINNED_BINARIES[tool]?.[key] : undefined;
  if (!spec) return undefined;
  const dir = joinFor(
    platform,
    cacheDir(env, platform),
    "bin",
    tool,
    spec.version,
  );
  const binaryName = platform === "win32" ? `${tool}.exe` : tool;
  const candidate = joinFor(platform, dir, binaryName);
  // Never hand back a cached binary whose integrity cannot be verified.
  return existsSync(candidate) && cachedBinaryVerifiedSync(candidate, spec)
    ? candidate
    : undefined;
}

async function defaultExtract(
  archive: Buffer,
  destDir: string,
  tool: string,
  format?: string,
): Promise<void> {
  // Magic bytes decide when present; otherwise fall back to the pinned
  // spec format so undecidable payloads fail in the expected extractor.
  const kind =
    detectArchiveFormat(archive) ?? (format === "zip" ? "zip" : "tar.gz");
  const tmp = join(destDir, `.archive-${process.pid}`);
  await removeCachePath(tmp);
  await mkdir(tmp, { recursive: true });
  const archivePath = join(
    tmp,
    kind === "zip" ? "archive.zip" : "archive.tar.gz",
  );
  await Bun.write(archivePath, archive);
  const tar = Bun.which("tar");
  const commands: string[][] = [];
  if (kind === "zip") {
    const unzip = Bun.which("unzip");
    // Prefer unzip; many libarchive-based `tar` builds also handle ZIP.
    if (unzip) commands.push([unzip, "-o", "-q", archivePath, "-d", tmp]);
    if (tar) commands.push([tar, "-xf", archivePath, "-C", tmp]);
    if (commands.length === 0)
      throw new Error(
        "ZIP extraction requires `unzip` or a ZIP-capable `tar` (e.g. libarchive) on PATH",
      );
  } else {
    if (!tar) throw new Error("tar is required to extract binaries");
    commands.push([tar, "-xf", archivePath, "-C", tmp]);
  }
  let extracted = false;
  for (const command of commands) {
    const extract = Bun.spawn(command, {
      stdout: "ignore",
      stderr: "ignore",
    });
    await extract.exited;
    if (extract.exitCode === 0) {
      extracted = true;
      break;
    }
  }
  if (!extracted)
    throw new Error(
      kind === "zip"
        ? "Failed to extract binary archive (ZIP): unzip/tar could not read it"
        : "Failed to extract binary archive",
    );
  // Move the binary found inside the archive to destDir.
  const queue = [tmp];
  const binaryName = tool === "opengrep" ? "opengrep" : tool;
  while (queue.length) {
    const dir = queue.shift()!;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        queue.push(full);
        continue;
      }
      const name = entry.name.toLowerCase();
      if (
        name === `${binaryName}.exe` ||
        name === binaryName ||
        name === `${binaryName}.bin`
      ) {
        // Preserve the `.exe` suffix: Windows members must land at the
        // `<tool>.exe` path downloadBinary/binaryPath look up.
        const destName =
          name === `${binaryName}.exe` ? `${binaryName}.exe` : binaryName;
        const dest = join(destDir, destName);
        // Renaming a file onto a directory throws EISDIR; clear any
        // directory seeded at the destination first.
        await removeCachePath(dest);
        await rename(full, dest);
        return;
      }
    }
  }
  throw new Error(`Binary ${binaryName} not found in archive`);
}

export interface DownloadOptions {
  fetch?: (url: string) => Promise<Response>;
  cacheDir?: string;
  platform?: string;
  arch?: string;
  expectedSha256?: string;
  extract?: (
    archive: Buffer,
    destDir: string,
    tool: string,
    format: BinaryFormat,
  ) => Promise<void>;
}

export async function downloadBinary(
  tool: string,
  options: DownloadOptions = {},
): Promise<string> {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const key = platformArch(platform, arch);
  const spec = key ? PINNED_BINARIES[tool]?.[key] : undefined;
  if (!spec)
    throw new Error(
      `No pinned spec for ${tool} on ${key ?? `${platform}-${arch}`}`,
    );
  const expected = options.expectedSha256 ?? spec.sha256;
  const cache = options.cacheDir ?? cacheDir(process.env, platform);
  const dir = join(cache, "bin", tool, spec.version);
  const binaryName = platform === "win32" ? `${tool}.exe` : tool;
  const target = join(dir, binaryName);
  if (existsSync(target)) {
    // A cache entry is only trusted after its integrity is re-established:
    // raw binaries must hash to the pinned checksum, extracted archives
    // must match the sidecar recorded when their archive verified.
    const inspection = await inspectCachedBinary(target, spec, expected);
    if (inspection) {
      // Establish/repair the sidecar only when a directly verified entry
      // has a missing or unverifiable sidecar, so a later archive cache
      // hit stays verifiable without re-hashing/re-writing on every hit.
      // writeSidecar removes the old sidecar first, so a directory planted
      // there is replaced instead of leaving the entry unverifiable.
      if (spec.format !== "raw" && inspection.direct) {
        let sidecarText: string | undefined;
        try {
          sidecarText = await readFile(sidecarPath(target), "utf8");
        } catch {
          sidecarText = undefined;
        }
        if (!sidecarVerifies(inspection.fileSha256, sidecarText, expected)) {
          await writeSidecar(target, inspection.fileSha256, expected);
        }
      }
      try {
        chmodSync(target, 0o755);
      } catch {
        /* chmod is best-effort on platforms without it */
      }
      return target;
    }
    // Tampered, truncated, or otherwise unverifiable: discard it and
    // re-download exactly once below. Never execute it. Recursive removal
    // also clears a directory seeded at the target or sidecar path.
    await removeCachePath(target);
    await removeCachePath(sidecarPath(target));
  }
  const fetcher = options.fetch ?? ((url: string) => fetch(url));
  const response = await fetcher(spec.url);
  if (!response.ok)
    throw new Error(`Failed to download ${tool}: ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  const sha = sha256Of(archive);
  if (sha !== expected)
    throw new Error(
      `Checksum mismatch for ${tool} ${spec.version}: expected ${expected.slice(0, 12)}..., got ${sha.slice(0, 12)}...`,
    );
  await ensureCacheDir(dir);
  if (spec.format === "raw") {
    await removeCachePath(target);
    await Bun.write(target, archive);
  } else {
    const extract = options.extract ?? defaultExtract;
    await extract(archive, dir, tool, spec.format);
    if (!existsSync(target))
      throw new Error(`Binary ${tool} not found after extraction`);
  }
  // Verify what landed on disk before recording it as trusted or returning
  // it for execution. For archive formats the archive checksum above is
  // the verification; the sidecar binds the extracted bytes to it.
  const landedSha256 = sha256Of(await readFile(target));
  if (spec.format === "raw" && landedSha256 !== expected) {
    await removeCachePath(target);
    throw new Error(
      `Checksum mismatch for ${tool} ${spec.version}: cached binary failed verification after download`,
    );
  }
  await writeSidecar(target, landedSha256, sha);
  try {
    chmodSync(target, 0o755);
  } catch {
    /* chmod is best-effort on platforms without it */
  }
  return target;
}
