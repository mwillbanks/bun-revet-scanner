import { bunExecutable } from "../bun-executable.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Adapter, PackageInput } from "../adapter.ts";
import { readJson } from "./shared.ts";
import { parseAdvisories } from "./npm.ts";

export async function runAudit(
  packages: PackageInput[],
  signal: AbortSignal,
  command = [bunExecutable(), "--tls-min-v1.3", "audit", "--json"],
) {
  signal.throwIfAborted();
  const cwd = await mkdtemp(join(tmpdir(), "revet-audit-"));
  try {
    // Alias every entry so multiple versions of one package remain reachable.
    const dependencies: Record<string, string> = {};
    const entries: Record<string, unknown[]> = {};
    for (const [i, pkg] of packages.entries()) {
      const key = "audit-" + i;
      const spec = pkg.name + "@" + pkg.version;
      dependencies[key] = "npm:" + spec;
      entries[key] = [spec, "", {}, ""];
    }
    const root = { name: "revet-audit", dependencies };
    await Bun.write(join(cwd, "package.json"), JSON.stringify(root));
    await Bun.write(
      join(cwd, "bun.lock"),
      JSON.stringify({
        lockfileVersion: 1,
        configVersion: 1,
        workspaces: { "": root },
        packages: entries,
      }),
    );
    signal.throwIfAborted();
    const child = Bun.spawn(command, {
      cwd,
      env: {
        HOME: cwd,
        USERPROFILE: cwd,
        BUN_CONFIG_REGISTRY: "https://registry.npmjs.org",
      },
      signal,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    try {
      const output = await readJson(child.stdout);
      return { code: await child.exited, output };
    } finally {
      if (child.exitCode === null) child.kill();
      await child.exited;
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export function createBunAudit(
  run: (
    packages: PackageInput[],
    signal: AbortSignal,
  ) => ReturnType<typeof runAudit> = runAudit,
): Adapter {
  return {
    async scan(packages, _context, signal) {
      const { code, output } = await run(packages, signal);
      if (code !== 0 && code !== 1) throw new Error("Bun audit failed");
      const result = parseAdvisories(packages, output);
      if (code === 1 && !result.findings.length)
        throw new Error("Incomplete Bun audit");
      return result;
    },
  };
}
export const bunAudit = createBunAudit();
