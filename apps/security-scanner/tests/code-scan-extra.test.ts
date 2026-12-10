import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadBinary } from "../src/binaries.ts";
import { loadCodeAdapter } from "../src/code-adapters/index.ts";
import {
  loadPackages,
  resolveChangedFiles,
  scanCode,
  scanDeps,
} from "../src/code-scan.ts";
import { parseConfig } from "../src/config.ts";

const roots: string[] = [];
function project(): string {
  const root = mkdtempSync(join(tmpdir(), "revet-extra-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("loadCodeAdapter", () => {
  test("returns a built-in adapter for a built-in name", async () => {
    const adapter = await loadCodeAdapter("betterleaks", "secrets");
    expect(adapter).toBeDefined();
    expect(typeof adapter.scan).toBe("function");
  });

  test("loads a custom adapter from a module path", async () => {
    const root = project();
    const modulePath = join(root, "custom-adapter.ts");
    writeFileSync(
      modulePath,
      `export const adapter = { scan: async () => ({ findings: [], sarif: {}, complete: true }) };`,
    );
    const adapter = await loadCodeAdapter("my-custom", "secrets", modulePath);
    const result = await adapter.scan(
      { repoRoot: root, signal: new AbortController().signal },
      { options: {} },
      new AbortController().signal,
    );
    expect(result.complete).toBe(true);
  });

  test("throws for a module without an adapter export", async () => {
    const root = project();
    const modulePath = join(root, "bad-adapter.ts");
    writeFileSync(modulePath, `export const notAnAdapter = {};`);
    await expect(loadCodeAdapter("bad", "secrets", modulePath)).rejects.toThrow(
      /adapter/i,
    );
  });

  test("throws for an unknown adapter with no module", async () => {
    await expect(loadCodeAdapter("nope", "code")).rejects.toThrow(/Unknown/i);
  });
});

describe("missing tool binary (public download path)", () => {
  test("throws a clear error when the tool has no pinned spec", async () => {
    await expect(
      downloadBinary("definitely-not-a-real-tool-xyz"),
    ).rejects.toThrow(/definitely-not-a-real-tool-xyz/);
  });
});

describe("resolveChangedFiles error path", () => {
  test("propagates a git failure", async () => {
    const git = async () => {
      throw new Error("git failed: not a repository");
    };
    await expect(resolveChangedFiles("/nope", "main", git)).rejects.toThrow(
      /git failed/,
    );
  });
});

describe("scanCode edge cases", () => {
  test("fallback-tree with require: any satisfied by any adapter", async () => {
    const config = parseConfig({
      secret_scanning: {
        policy: {
          mode: "fallback-tree",
          fatal_severities: ["high"],
          warn_severities: ["medium"],
          tree: [
            {
              id: "primary",
              adapters: ["betterleaks", "kingfisher"],
              require: "any",
              on_failure: "apply_fail_mode",
            },
          ],
        },
        adapters: {
          betterleaks: { enabled: true },
          kingfisher: { enabled: true },
        },
      },
    });
    const result = await scanCode(
      "secrets",
      { repoRoot: "/repo", signal: new AbortController().signal },
      config,
      {
        loadAdapter: async (name) => ({
          scan: async () => ({
            findings: [],
            sarif: {},
            complete: name === "kingfisher",
          }),
        }),
      },
    );
    expect(result.complete).toBe(true);
  });

  test("a throwing adapter is diagnosed and the scan continues", async () => {
    const config = parseConfig({
      secret_scanning: {
        policy: {
          mode: "fallback-tree",
          fatal_severities: ["high"],
          warn_severities: ["medium"],
          tree: [
            {
              id: "primary",
              adapters: ["betterleaks"],
              require: "all",
              on_failure: "apply_fail_mode",
            },
          ],
        },
        adapters: { betterleaks: { enabled: true } },
      },
    });
    const diagnostics: string[] = [];
    const result = await scanCode(
      "secrets",
      { repoRoot: "/repo", signal: new AbortController().signal },
      config,
      {
        diagnostic: (message) => diagnostics.push(message),
        loadAdapter: async () => ({
          scan: async () => {
            throw new Error("boom");
          },
        }),
      },
    );
    expect(result.complete).toBe(false);
    expect(diagnostics.some((message) => message.includes("boom"))).toBe(true);
  });

  test("a custom adapter loads via its configured module path", async () => {
    const root = project();
    const modulePath = join(root, "custom.ts");
    writeFileSync(
      modulePath,
      `export const adapter = { scan: async () => ({ findings: [], sarif: {}, complete: true }) };`,
    );
    const config = parseConfig({
      secret_scanning: {
        policy: {
          mode: "fallback-tree",
          fatal_severities: ["high"],
          warn_severities: ["medium"],
          tree: [
            {
              id: "primary",
              adapters: ["my-custom"],
              require: "all",
              on_failure: "apply_fail_mode",
            },
          ],
        },
        adapters: {
          custom: [
            {
              name: "my-custom",
              module: modulePath,
              enabled: true,
              timeout_ms: 1000,
              batch_size: 100,
              retries: 0,
            },
          ],
        },
      },
    });
    const result = await scanCode(
      "secrets",
      { repoRoot: root, signal: new AbortController().signal },
      config,
    );
    expect(result.complete).toBe(true);
  });

  test("default diagnostic is used when no diagnostic is provided", async () => {
    const config = parseConfig({
      secret_scanning: {
        policy: {
          mode: "fallback-tree",
          fatal_severities: ["high"],
          warn_severities: ["medium"],
          tree: [
            {
              id: "primary",
              adapters: ["betterleaks"],
              require: "all",
              on_failure: "apply_fail_mode",
            },
          ],
        },
        adapters: { betterleaks: { enabled: true } },
      },
    });
    const result = await scanCode(
      "secrets",
      { repoRoot: "/repo", signal: new AbortController().signal },
      config,
      {
        loadAdapter: async () => ({
          scan: async () => {
            throw new Error("boom-default");
          },
        }),
      },
    );
    expect(result.complete).toBe(false);
  });

  test("a hung adapter is aborted by its timeout", async () => {
    const config = parseConfig({
      secret_scanning: {
        policy: {
          mode: "fallback-tree",
          fatal_severities: ["high"],
          warn_severities: ["medium"],
          tree: [
            {
              id: "primary",
              adapters: ["betterleaks"],
              require: "all",
              on_failure: "apply_fail_mode",
            },
          ],
        },
        adapters: {
          betterleaks: { enabled: true, timeout_ms: 10 },
        },
      },
    });
    const result = await scanCode(
      "secrets",
      { repoRoot: "/repo", signal: new AbortController().signal },
      config,
      {
        loadAdapter: async () => ({
          scan: async (_input: never, _ctx: never, signal: AbortSignal) => {
            return new Promise((_resolve, reject) => {
              signal.addEventListener("abort", () =>
                reject(new Error("aborted")),
              );
            });
          },
        }),
      },
    );
    expect(result.complete).toBe(false);
  });
});

describe("loadPackages edge cases", () => {
  test("throws for an invalid lockfile", async () => {
    const root = project();
    writeFileSync(join(root, "bun.lock"), "not json {{{");
    await expect(loadPackages(root)).rejects.toThrow(/not valid JSON/);
  });

  test("skips entries without a version or with a non-npm specifier", async () => {
    const root = project();
    writeFileSync(
      join(root, "bun.lock"),
      JSON.stringify({
        lockfileVersion: 2,
        packages: {
          valid: ["valid@1.0.0", ""],
          "workspace-pkg": ["workspace-pkg@workspace:./packages/x", ""],
          "no-version": ["no-version", ""],
        },
      }),
    );
    const packages = await loadPackages(root);
    expect(packages).toEqual([
      {
        name: "valid",
        version: "1.0.0",
        tarball: "https://registry.npmjs.org/valid/-/valid-1.0.0.tgz",
      },
    ]);
  });

  test("handles a spec that is not an array", async () => {
    const root = project();
    writeFileSync(
      join(root, "bun.lock"),
      JSON.stringify({
        lockfileVersion: 2,
        packages: {
          "string-spec": "string-spec@2.0.0",
        },
      }),
    );
    const packages = await loadPackages(root);
    expect(packages).toEqual([
      {
        name: "string-spec",
        version: "2.0.0",
        tarball:
          "https://registry.npmjs.org/string-spec/-/string-spec-2.0.0.tgz",
      },
    ]);
  });
});

describe("scanDeps edge cases", () => {
  test("forwards diagnostics to the caller", async () => {
    const diagnostics: string[] = [];
    const config = parseConfig({ fail_mode: "open" });
    const result = await scanDeps(
      {
        packages: [
          {
            name: "is-number",
            version: "7.0.0",
            tarball:
              "https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz",
          },
        ],
      },
      config,
      {
        diagnostic: (message) => diagnostics.push(message),
        runner: {
          run: async () => ({ findings: [], complete: false }),
          close: () => {},
        } as never,
        verify: async () => true,
      },
    );
    expect(result.complete).toBe(false);
    expect(diagnostics.length).toBeGreaterThan(0);
  });

  test("complete is true when the scan succeeds", async () => {
    const config = parseConfig({ fail_mode: "open" });
    const result = await scanDeps({ packages: [] }, config, {
      runner: {
        run: async () => ({ findings: [], complete: true }),
        close: () => {},
      } as never,
    });
    expect(result.complete).toBe(true);
  });
});
