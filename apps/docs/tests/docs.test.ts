import { describe, expect, test } from "bun:test";
import { renderPage, rewriteContent } from "../scripts/build.ts";
import { normalizeBase, pagePath } from "../src/pages.ts";
import { searchPages } from "../src/search.ts";

describe("native documentation", () => {
  test("accepts root and repository paths but rejects unsafe base values", () => {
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
  test("ranks title matches first and requires all query terms", () => {
    const body = { title: "Other", text: "cache storage", url: "/other/" };
    const title = { title: "Cache", text: "storage", url: "/cache/" };
    expect(searchPages([body, title], "cache storage")).toEqual([title, body]);
    expect(searchPages([body], "cache unknown")).toEqual([]);
    expect(searchPages([body], " ")).toEqual([]);
  });
  test("normalizes Markdown routes and rejects broken or executable links", async () => {
    expect(
      await rewriteContent(
        '<a href="setup.md#installation">Setup</a>',
        "",
        "/bun-revet-scanner/",
      ),
    ).toContain('href="/bun-revet-scanner/setup/#installation"');
    expect(
      await rewriteContent('<a href="#heading">Heading</a>', "setup", "/"),
    ).toContain('href="/setup/#heading"');
    await expect(
      rewriteContent('<a href="missing.md">Missing</a>', "", "/"),
    ).rejects.toThrow();
    await expect(
      rewriteContent('<a href="javascript:alert(1)">Invalid</a>', "", "/"),
    ).rejects.toThrow();
  });
  test("renders static navigation, escaped titles, and the requested base", () => {
    const html = renderPage(
      "<Title>",
      "setup",
      "<h1>Installation</h1>",
      "/bun-revet-scanner/",
    );
    expect(html).toContain("&lt;Title&gt;");
    expect(html).toContain('href="/bun-revet-scanner/assets/style.css"');
    expect(html).toContain('href="/bun-revet-scanner/assets/logo.svg"');
    expect(html).not.toContain('class="hero-art"');
    const home = renderPage(
      "Bun Revet Scanner",
      "",
      "<h1>Bun Revet Scanner</h1>",
      "/bun-revet-scanner/",
    );
    expect(home).toContain('src="/bun-revet-scanner/assets/hero.svg"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("<noscript>");
  });
});
