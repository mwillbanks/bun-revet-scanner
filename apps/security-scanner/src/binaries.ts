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
  format: "archive" | "raw";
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
      format: "archive",
    },
    "linux-arm64": {
      tool: "betterleaks",
      version: "1.10.1",
      url: "https://github.com/betterleaks/betterleaks/releases/download/v1.10.1/betterleaks_1.10.1_linux_arm64.tar.gz",
      sha256:
        "62a63199f9f61a6b5e5a6f58f048493db20fbc8c770014f4d903a4d97886e1bf",
      format: "archive",
    },
    "darwin-x64": {
      tool: "betterleaks",
      version: "1.10.1",
      url: "https://github.com/betterleaks/betterleaks/releases/download/v1.10.1/betterleaks_1.10.1_darwin_x64.tar.gz",
      sha256:
        "1ae2e3885d161918d8ad2e911e205e73f0d9ffba52c85b38126586c52d355ef4",
      format: "archive",
    },
    "darwin-arm64": {
      tool: "betterleaks",
      version: "1.10.1",
      url: "https://github.com/betterleaks/betterleaks/releases/download/v1.10.1/betterleaks_1.10.1_darwin_arm64.tar.gz",
      sha256:
        "ca91eb3b006f15478411f235b5e2712fb15cea74f6701ebadc2364efe0af1403",
      format: "archive",
    },
    "win32-x64": {
      tool: "betterleaks",
      version: "1.10.1",
      url: "https://github.com/betterleaks/betterleaks/releases/download/v1.10.1/betterleaks_1.10.1_windows_x64.zip",
      sha256:
        "53d4b37635a999992fb8e1d79f8215279315cbb3b4139314289b69407e79143d",
      format: "archive",
    },
    "win32-arm64": {
      tool: "betterleaks",
      version: "1.10.1",
      url: "https://github.com/betterleaks/betterleaks/releases/download/v1.10.1/betterleaks_1.10.1_windows_arm64.zip",
      sha256:
        "f93d26dfc7b939f967c74e3f908b44faec1b1cb6ffb29c75c0a1d7e713ab8f70",
      format: "archive",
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

function platformArch(platform: string, arch: string): string {
  const p =
    platform === "darwin" ? "darwin" : platform === "win32" ? "win32" : "linux";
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
  const extract = Bun.spawn([tar, "-xf", join(tmp, "archive.bin"), "-C", tmp], {
    stdout: "ignore",
    stderr: "ignore",
  });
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
  if (!spec) throw new Error(`No pinned spec for ${tool} on ${key}`);
  const cache = options.cacheDir ?? cacheDir(process.env, platform);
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
  if (spec.format === "raw") {
    await Bun.write(target, archive);
  } else {
    const extract = options.extract ?? defaultExtract;
    await extract(archive, dir, tool);
    if (!existsSync(target))
      throw new Error(`Binary ${tool} not found after extraction`);
  }
  try {
    chmodSync(target, 0o755);
  } catch {
    /* chmod is best-effort on platforms without it */
  }
  return target;
}
