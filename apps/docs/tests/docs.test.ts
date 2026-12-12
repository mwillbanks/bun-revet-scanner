import { describe, expect, test } from "bun:test";
import { normalizeBase, pagePath, pages } from "../src/pages.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("Fumadocs documentation", () => {
  test("accepts safe root and repository base paths", () => {
    expect(normalizeBase("/")).toBe("/");
    expect(normalizeBase("/bun-revet-scanner/")).toBe("/bun-revet-scanner/");
    for (const base of [
      "//",
      "https://example.test/",
      "/../",
      "/test",
      '/a"b/',
    ])
      expect(() => normalizeBase(base)).toThrow();
    expect(pagePath("/bun-revet-scanner/", "setup")).toBe(
      "/bun-revet-scanner/setup/",
    );
  });

  test("registers every content page with unique routes", () => {
    const docsDir = join(__dirname, "../content");
    expect(new Set(pages.map((page) => page.slug)).size).toBe(pages.length);
    for (const page of pages)
      expect(readFileSync(join(docsDir, page.file), "utf8")).toMatch(
        /^---\ntitle: "[^"]+"\ndescription: "[^"]+"\n---/u,
      );
  });

  test("defines Diataxis navigation and scanning guides", () => {
    const docsDir = join(__dirname, "../content");
    const metadata = JSON.parse(
      readFileSync(join(docsDir, "meta.json"), "utf8"),
    );
    expect(metadata.pages).toContain("---Tutorial---");
    expect(metadata.pages).toContain("---How-to---");
    expect(metadata.pages).toContain("---Reference---");
    expect(metadata.pages).toContain("---Explanation---");
    expect(metadata.pages).toContain("...scanning");
    for (const kind of ["dependencies", "secrets", "code"])
      expect(
        readFileSync(join(docsDir, "scanning", kind + ".md"), "utf8"),
      ).toContain("scan --kind " + (kind === "dependencies" ? "deps" : kind));
  });
});

describe("scan documentation", () => {
  test("README documents the scan subcommand and action", () => {
    const readme = readFileSync(
      join(__dirname, "../../security-scanner/README.md"),
      "utf8",
    );
    expect(readme).toContain("[secret_scanning]");
    expect(readme).toContain("[code_scanning]");
    expect(readme).toContain("action.yml");
  });

  test("docs document all scanning modes", () => {
    const docsDir = join(__dirname, "../content");
    const configuration = readFileSync(
      join(docsDir, "configuration.md"),
      "utf8",
    );
    const setup = readFileSync(join(docsDir, "setup.md"), "utf8");
    expect(configuration).toContain("[secret_scanning]");
    expect(configuration).toContain("[code_scanning]");
    expect(setup).toContain("scan");
  });
});
