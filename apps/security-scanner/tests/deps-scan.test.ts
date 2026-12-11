import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPackages, scanDeps } from "../src/code-scan.ts";
import { parseConfig } from "../src/config.ts";

const roots: string[] = [];
function project(): string {
  const root = mkdtempSync(join(tmpdir(), "revet-deps-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

const pkg = {
  name: "is-number",
  version: "7.0.0",
  tarball: "https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz",
};

function writeLockfile(root: string) {
  // Representative bun.lock v2 JSONC: trailing commas and comments, plus a
  // string containing "//" and a trailing-comma-looking sequence that must
  // survive comment/comma stripping.
  writeFileSync(
    join(root, "bun.lock"),
    `{
  // lockfile comment
  "lockfileVersion": 2,
  "packages": {
    "is-number": ["is-number@7.0.0", "",],
    "@scope/pkg": ["@scope/pkg@1.2.3", "", /* inline */],
    "with-url": ["with-url@2.0.0", "https://example.com/a,b}",],
  },
}
`,
  );
}

describe("loadPackages", () => {
  test("parses the lockfile into ResolvedInput[]", async () => {
    const root = project();
    writeLockfile(root);
    const packages = await loadPackages(root);
    expect(packages).toEqual([
      {
        name: "is-number",
        version: "7.0.0",
        tarball: "https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz",
      },
      {
        name: "@scope/pkg",
        version: "1.2.3",
        tarball: "https://registry.npmjs.org/@scope/pkg/-/pkg-1.2.3.tgz",
      },
      {
        name: "with-url",
        version: "2.0.0",
        tarball: "https://registry.npmjs.org/with-url/-/with-url-2.0.0.tgz",
      },
    ]);
  });

  test("derives identities from resolved specs, not installation-path keys", async () => {
    const root = project();
    // bun.lock keys are installation paths: nested entries append the real
    // package name to a parent path, and npm aliases use the alias as the
    // key. The resolved spec in value[0] carries the real name@version.
    writeFileSync(
      join(root, "bun.lock"),
      JSON.stringify({
        lockfileVersion: 2,
        packages: {
          "is-number": ["is-number@7.0.0", ""],
          "@babel/core/semver": ["semver@6.3.2", ""],
          // Same real package@version as the nested entry above: deduped.
          semver: ["semver@6.3.2", ""],
          "@babel/core/@scope/pkg": ["@scope/pkg@1.2.3", ""],
          "@typescript/old": ["typescript@6.0.3", ""],
          "@contextrx/particle-health-api/typescript": [
            "@typescript/typescript6@6.0.2",
            "",
          ],
          "web-vitals-soft-navs": ["web-vitals@6.2.1", ""],
          "@mwillbanks/bun-revet-scanner": [
            "@mwillbanks/bun-revet-scanner@workspace:apps/security-scanner",
          ],
        },
      }),
    );
    const packages = await loadPackages(root);
    expect(packages).toEqual([
      {
        name: "is-number",
        version: "7.0.0",
        tarball: "https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz",
      },
      {
        name: "semver",
        version: "6.3.2",
        tarball: "https://registry.npmjs.org/semver/-/semver-6.3.2.tgz",
      },
      {
        name: "@scope/pkg",
        version: "1.2.3",
        tarball: "https://registry.npmjs.org/@scope/pkg/-/pkg-1.2.3.tgz",
      },
      {
        name: "typescript",
        version: "6.0.3",
        tarball: "https://registry.npmjs.org/typescript/-/typescript-6.0.3.tgz",
      },
      {
        name: "@typescript/typescript6",
        version: "6.0.2",
        tarball:
          "https://registry.npmjs.org/@typescript/typescript6/-/typescript6-6.0.2.tgz",
      },
      {
        name: "web-vitals",
        version: "6.2.1",
        tarball: "https://registry.npmjs.org/web-vitals/-/web-vitals-6.2.1.tgz",
      },
    ]);
  });

  test("throws when the lockfile is missing", async () => {
    const root = project();
    await expect(loadPackages(root)).rejects.toThrow(/lockfile/i);
  });

  test("rejects a lockfile with an unterminated block comment", async () => {
    const root = project();
    writeFileSync(join(root, "bun.lock"), `{"packages": {} /*`);
    await expect(loadPackages(root)).rejects.toThrow(/not valid JSON/i);
  });

  test("rejects a lockfile with an unterminated string", async () => {
    const root = project();
    writeFileSync(join(root, "bun.lock"), `{"packages": {"x": "abc}}`);
    await expect(loadPackages(root)).rejects.toThrow(/unterminated/i);
  });
});

describe("scanDeps", () => {
  test("converts findings into CodeScanFindings and a SARIF document", async () => {
    const harness = {
      calls: [] as string[],
      async runner(request: { provider: string; packages: (typeof pkg)[] }) {
        harness.calls.push(request.provider);
        return {
          findings: [
            {
              package: { name: "is-number", version: "7.0.0" },
              id: "GHSA-x",
              severity: "high" as const,
              level: "fatal" as const,
              description: "is-number has a known issue",
              url: "https://example.com/advisory",
            },
          ],
          complete: true,
        };
      },
    };
    const config = parseConfig({ fail_mode: "open" });
    const result = await scanDeps({ packages: [pkg] }, config, {
      runner: {
        run: async (request: never) => {
          const req = request as { provider: string; packages: (typeof pkg)[] };
          return harness.runner(req);
        },
        close: () => {},
      } as never,
      verify: async () => true,
    });
    expect(result.findings.length).toBeGreaterThan(0);
    expect(result.findings[0]).toMatchObject({
      tool: "deps",
      ruleId: "GHSA-x",
      file: "is-number",
    });
    expect(result.sarif).toMatchObject({ version: "2.1.0" });
    const sarif = result.sarif as {
      runs: Array<{ results: Array<{ ruleId: string }> }>;
    };
    expect(sarif.runs[0]?.results).toContainEqual(
      expect.objectContaining({ ruleId: "GHSA-x" }),
    );
    expect(result.complete).toBe(true);
    expect(result.failOnFindings).toBe(true);
  });

  test("coverage failure marks the scan incomplete", async () => {
    const config = parseConfig({ fail_mode: "closed" });
    const result = await scanDeps({ packages: [pkg] }, config, {
      runner: {
        run: async () => ({ findings: [], complete: false }),
        close: () => {},
      } as never,
      verify: async () => true,
    });
    expect(result.complete).toBe(false);
  });
});
