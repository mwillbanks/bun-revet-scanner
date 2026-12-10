import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

function joinFor(platform: string, ...parts: string[]): string {
  const separator = platform === "win32" ? "\\" : "/";
  const cleaned = parts
    .filter((part) => part.length > 0)
    .map((part) => part.replace(/[\\/]+$/, ""));
  return cleaned.join(separator);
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
 * Identify an archive as ZIP or tar.gz. Magic bytes win over the pinned
 * spec hint (PK\x03\x04 for ZIP, 1f 8b for gzip); the hint is only a
 * fallback for archives whose leading bytes are not decisive.
 */
export function detectArchiveFormat(
  bytes: Uint8Array,
  hint?: string,
): ArchiveFormat {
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
  if (hint === "zip" || hint?.includes(".zip")) return "zip";
  if (hint === "tar.gz" || hint === "archive") return "tar.gz";
  return "tar.gz";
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
export function platformArch(
  platform: string,
  arch: string,
): string | undefined {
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
 * A cached archive binary cannot be hashed against the pinned *archive*
 * checksum, so downloads record a two-line sidecar next to the binary:
 * line 1 is the extracted binary's sha256, line 2 the verified archive
 * sha256 it was extracted from. Tampering with either the binary or the
 * sidecar breaks the pair.
 */
async function writeSidecar(
  target: string,
  binarySha256: string,
  archiveSha256: string,
): Promise<void> {
  try {
    await Bun.write(sidecarPath(target), `${binarySha256}\n${archiveSha256}\n`);
  } catch {
    /* the sidecar is best-effort integrity metadata */
  }
}

function sidecarMatches(
  sidecar: string,
  fileSha256: string,
  expectedSha256: string,
  specSha256: string,
): boolean {
  const lines = sidecar
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines[0] !== fileSha256) return false;
  if (lines[1]) return lines[1] === expectedSha256;
  // Legacy single-line sidecar (binary hash only): trust it only when the
  // expected checksum is the pinned spec checksum.
  return expectedSha256 === specSha256;
}

async function cachedBinaryVerified(
  target: string,
  spec: BinarySpec,
  expectedSha256: string,
): Promise<boolean> {
  let bytes: Buffer;
  try {
    bytes = await readFile(target);
  } catch {
    return false;
  }
  const fileSha256 = sha256Of(bytes);
  if (fileSha256 === expectedSha256) return true;
  if (spec.format === "raw") return false;
  try {
    const sidecar = await readFile(sidecarPath(target), "utf8");
    return sidecarMatches(sidecar, fileSha256, expectedSha256, spec.sha256);
  } catch {
    return false;
  }
}

function cachedBinaryVerifiedSync(target: string, spec: BinarySpec): boolean {
  let fileSha256: string;
  try {
    fileSha256 = sha256Of(readFileSync(target));
  } catch {
    return false;
  }
  if (fileSha256 === spec.sha256) return true;
  if (spec.format === "raw") return false;
  try {
    return sidecarMatches(
      readFileSync(sidecarPath(target), "utf8"),
      fileSha256,
      spec.sha256,
      spec.sha256,
    );
  } catch {
    return false;
  }
}

export function cacheDir(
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
  const kind = detectArchiveFormat(archive, format);
  const tmp = join(destDir, `.archive-${process.pid}`);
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
        await rename(full, join(destDir, destName));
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
    if (await cachedBinaryVerified(target, spec, expected)) {
      // Establish the sidecar for entries verified by direct hash so a
      // later archive cache hit stays verifiable.
      if (spec.format !== "raw" && !existsSync(sidecarPath(target))) {
        const fileSha256 = sha256Of(await readFile(target));
        await writeSidecar(target, fileSha256, expected);
      }
      try {
        chmodSync(target, 0o755);
      } catch {
        /* chmod is best-effort on platforms without it */
      }
      return target;
    }
    // Tampered, truncated, or otherwise unverifiable: discard it and
    // re-download exactly once below. Never execute it.
    await rm(target, { force: true });
    await rm(sidecarPath(target), { force: true });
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
  await mkdir(dir, { recursive: true });
  if (spec.format === "raw") {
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
    await rm(target, { force: true });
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
