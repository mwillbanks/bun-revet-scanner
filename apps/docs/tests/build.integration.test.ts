import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildDocs } from "../scripts/build.ts";
import { verifyBuild } from "../scripts/verify-build.ts";

test("builds and verifies root and GitHub Pages documentation", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "revet-docs-"));
  try {
    for (const [name, base] of [
      ["root", "/"],
      ["pages", "/bun-revet-scanner/"],
    ] as const) {
      const outDir = join(temporary, name);
      await buildDocs({ base, outDir });
      await verifyBuild({ base, outDir });
      const search = await Bun.file(join(outDir, "search.json")).json();
      expect(
        search.every((page: { url: string }) => page.url.startsWith(base)),
      ).toBe(true);
      const home = await Bun.file(join(outDir, "index.html")).text();
      expect(home).toContain(`src="${base}assets/client.js"`);
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
