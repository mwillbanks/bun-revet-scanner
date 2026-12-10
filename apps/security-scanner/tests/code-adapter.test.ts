import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeSeverity } from "../src/code-adapter.ts";
import { loadCodeAdapter } from "../src/code-adapters/index.ts";

describe("normalizeSeverity", () => {
  test("maps BLOCKER/CRITICAL/HIGH/MEDIUM/LOW/UNKNOWN to severities", () => {
    expect(normalizeSeverity("BLOCKER")).toBe("malware");
    expect(normalizeSeverity("CRITICAL")).toBe("critical");
    expect(normalizeSeverity("HIGH")).toBe("high");
    expect(normalizeSeverity("MEDIUM")).toBe("medium");
    expect(normalizeSeverity("LOW")).toBe("low");
    expect(normalizeSeverity("UNKNOWN")).toBe("unknown");
  });

  test("maps malware-class names and mixed case", () => {
    expect(normalizeSeverity("MALWARE")).toBe("malware");
    expect(normalizeSeverity("critical")).toBe("critical");
    expect(normalizeSeverity("High")).toBe("high");
  });

  test("null, non-strings, and unknown values become unknown", () => {
    expect(normalizeSeverity(null)).toBe("unknown");
    expect(normalizeSeverity(undefined)).toBe("unknown");
    expect(normalizeSeverity(42)).toBe("unknown");
    expect(normalizeSeverity("SEVERE")).toBe("unknown");
  });
});

describe("loadCodeAdapter", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0))
      rmSync(root, { recursive: true, force: true });
  });
  function plugin(source: string): string {
    const root = mkdtempSync(join(tmpdir(), "revet-plugin-"));
    roots.push(root);
    const path = join(root, "plugin.ts");
    writeFileSync(path, source);
    return path;
  }

  test("resolves built-ins only within their own kind", async () => {
    expect(typeof (await loadCodeAdapter("betterleaks", "secrets")).scan).toBe(
      "function",
    );
    expect(typeof (await loadCodeAdapter("opengrep", "code")).scan).toBe(
      "function",
    );
    await expect(loadCodeAdapter("opengrep", "secrets")).rejects.toThrow(
      /Unknown secrets scan adapter: opengrep/,
    );
    await expect(loadCodeAdapter("betterleaks", "code")).rejects.toThrow(
      /Unknown code scan adapter: betterleaks/,
    );
  });

  test("prototype names such as constructor do not match a built-in", async () => {
    await expect(loadCodeAdapter("constructor", "secrets")).rejects.toThrow(
      /Unknown/,
    );
    await expect(loadCodeAdapter("constructor", "code")).rejects.toThrow(
      /Unknown/,
    );
    await expect(loadCodeAdapter("toString", "code")).rejects.toThrow(
      /Unknown/,
    );
  });

  test("loads a named adapter export", async () => {
    const path = plugin(
      `export const adapter = { async scan() { return { findings: [], sarif: {}, complete: true }; } };\n`,
    );
    const adapter = await loadCodeAdapter("mine", "code", path);
    const result = await adapter.scan(
      { repoRoot: "/repo", signal: new AbortController().signal },
      { options: {} },
      new AbortController().signal,
    );
    expect(result.complete).toBe(true);
  });

  test("loads a default export", async () => {
    const path = plugin(
      `export default { async scan() { return { findings: [], sarif: {}, complete: true }; } };\n`,
    );
    const adapter = await loadCodeAdapter("mine", "secrets", path);
    const result = await adapter.scan(
      { repoRoot: "/repo", signal: new AbortController().signal },
      { options: {} },
      new AbortController().signal,
    );
    expect(result.complete).toBe(true);
  });

  test("configured module takes precedence over a cross-kind built-in name", async () => {
    const path = plugin(
      `export const adapter = { async scan() { return { findings: [], sarif: {}, complete: true }; } };\n`,
    );
    // "opengrep" is a code built-in; as a secrets custom adapter with a
    // module it must load the module, not silently select the built-in.
    const adapter = await loadCodeAdapter("opengrep", "secrets", path);
    const result = await adapter.scan(
      { repoRoot: "/repo", signal: new AbortController().signal },
      { options: {} },
      new AbortController().signal,
    );
    expect(result.complete).toBe(true);
  });

  test("rejects a plugin without a valid adapter export", async () => {
    const path = plugin(`export const other = 1;\n`);
    await expect(loadCodeAdapter("mine", "code", path)).rejects.toThrow(
      /Invalid code scan plugin/,
    );
  });
});
