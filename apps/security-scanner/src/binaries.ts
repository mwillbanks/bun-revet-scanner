import { createHash } from "node:crypto";
import { chmodSync, existsSync } from "node:fs";
import { mkdir, readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

function joinFor(platform: string, ...parts: string[]): string {
  const separator = platform === "win32" ? "\\" : "/";
  const cleaned = parts
    .filter((part) => part.length > 0)
    .map((part) => part.replace(/[\\/]+$/, ""));
  return cleaned.join(separator);
}

export interface BinarySpec {
  tool: string;
  version: string;
  url: string;
  sha256: string;
}

/**
 * Pinned releases for the supported tools. Only platforms we have verified
 * checksums for are listed; other platforms must use a user-installed binary
 * from PATH.
 */
export const PINNED_BINARIES: Record<string, Record<string, BinarySpec>> = {
  gitleaks: {
    "linux-x64": {
      tool: "gitleaks",
      version: "8.30.1",
      url: "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz",
      sha256:
        "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
    },
    "linux-arm64": {
      tool: "gitleaks",
      version: "8.30.1",
      url: "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_arm64.tar.gz",
      sha256:
        "e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080",
    },
    "darwin-x64": {
      tool: "gitleaks",
      version: "8.30.1",
      url: "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_darwin_x64.tar.gz",
      sha256:
        "dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709",
    },
    "darwin-arm64": {
      tool: "gitleaks",
      version: "8.30.1",
      url: "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_darwin_arm64.tar.gz",
      sha256:
        "b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5",
    },
    "win32-x64": {
      tool: "gitleaks",
      version: "8.30.1",
      url: "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_windows_x64.zip",
      sha256:
        "d29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e",
    },
  },
  opengrep: {
    "linux-x64": {
      tool: "opengrep",
      version: "1.33.1",
      url: "https://github.com/opengrep/opengrep/releases/download/v1.33.1/opengrep-core_linux_x86.tar.gz",
      sha256:
        "1a78593c369cd58a8545a1dfb2ce548139f028a1af4ea7d08bc5ce8385cde243",
    },
    "linux-arm64": {
      tool: "opengrep",
      version: "1.33.1",
      url: "https://github.com/opengrep/opengrep/releases/download/v1.33.1/opengrep-core_linux_aarch64.tar.gz",
      sha256:
        "ddf75d465d9f1571fa43b9b43291826d60c59789bb2409b45e0a98a23df8479a",
    },
    "darwin-x64": {
      tool: "opengrep",
      version: "1.33.1",
      url: "https://github.com/opengrep/opengrep/releases/download/v1.33.1/opengrep-core_osx_x86.tar.gz",
      sha256:
        "f590e905886794f1c20643a4d80bc9e094ef4454e5e4481bcda1031776d902bb",
    },
    "darwin-arm64": {
      tool: "opengrep",
      version: "1.33.1",
      url: "https://github.com/opengrep/opengrep/releases/download/v1.33.1/opengrep-core_osx_aarch64.tar.gz",
      sha256:
        "cce019aba35ba0c79f74b22fc9e2f8562ca651d76d5a04d7dcc440f967e45930",
    },
    "win32-x64": {
      tool: "opengrep",
      version: "1.33.1",
      url: "https://github.com/opengrep/opengrep/releases/download/v1.33.1/opengrep-core_windows_x86.zip",
      sha256:
        "5cd512bcd688e9cb1fe5203b742cbdeca05d144f807e4785815b782315169a83",
    },
  },
};

function platformArch(
  platform: string,
  arch: string,
): string {
  const p = platform === "darwin" ? "darwin" : platform === "win32" ? "win32" : "linux";
  const a = arch === "arm64" || arch === "arm" ? "arm64" : "x64";
  return `${p}-${a}`;
}

export function cacheDir(
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
): string {
  const xdg = env.XDG_CACHE_HOME?.trim();
  if (xdg) return joinFor(platform, xdg, "bun-revet-scanner");
  if (platform === "darwin")
    return joinFor(platform, env.HOME ?? homedir(), "Library", "Caches", "bun-revet-scanner");
  if (platform === "win32")
    return joinFor(platform, env.LOCALAPPDATA ?? env.HOME ?? ".", "bun-revet-scanner");
  return joinFor(platform, env.HOME ?? homedir(), ".cache", "bun-revet-scanner");
}

export function binaryPath(
  tool: string,
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
  arch: string = process.arch,
): string | undefined {
  const spec = PINNED_BINARIES[tool]?.[platformArch(platform, arch)];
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
  return existsSync(candidate) ? candidate : undefined;
}

async function defaultExtract(
  archive: Buffer,
  destDir: string,
  tool: string,
): Promise<void> {
  const tmp = join(destDir, `.archive-${process.pid}`);
  await mkdir(tmp, { recursive: true });
  await Bun.write(join(tmp, "archive.bin"), archive);
  const tar = Bun.which("tar");
  if (!tar) throw new Error("tar is required to extract binaries");
  const extract = Bun.spawn(
    [tar, "-xf", join(tmp, "archive.bin"), "-C", tmp],
    { stdout: "ignore", stderr: "ignore" },
  );
  await extract.exited;
  if (extract.exitCode !== 0)
    throw new Error("Failed to extract binary archive");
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
        await rename(full, join(destDir, binaryName));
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
  extract?: (archive: Buffer, destDir: string, tool: string) => Promise<void>;
}

export async function downloadBinary(
  tool: string,
  options: DownloadOptions = {},
): Promise<string> {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const key = platformArch(platform, arch);
  const spec = PINNED_BINARIES[tool]?.[key];
  if (!spec)
    throw new Error(`No pinned spec for ${tool} on ${key}`);
  const cache =
    options.cacheDir ?? cacheDir(process.env, platform);
  const dir = join(cache, "bin", tool, spec.version);
  const binaryName = platform === "win32" ? `${tool}.exe` : tool;
  const target = join(dir, binaryName);
  if (existsSync(target)) return target;
  const fetcher = options.fetch ?? ((url: string) => fetch(url));
  const response = await fetcher(spec.url);
  if (!response.ok)
    throw new Error(`Failed to download ${tool}: ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  const sha = createHash("sha256").update(archive).digest("hex");
  const expected = options.expectedSha256 ?? spec.sha256;
  if (sha !== expected)
    throw new Error(
      `Checksum mismatch for ${tool} ${spec.version}: expected ${expected.slice(0, 12)}..., got ${sha.slice(0, 12)}...`,
    );
  await mkdir(dir, { recursive: true });
  const extract = options.extract ?? defaultExtract;
  await extract(archive, dir, tool);
  if (!existsSync(target))
    throw new Error(`Binary ${tool} not found after extraction`);
  try {
    chmodSync(target, 0o755);
  } catch {
    /* chmod is best-effort on platforms without it */
  }
  return target;
}
