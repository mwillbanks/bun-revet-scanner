import { describe, expect, test } from "bun:test";
import { renderPage, rewriteContent } from "../scripts/build.ts";
import { normalizeBase, pagePath } from "../src/pages.ts";
import { searchPages } from "../src/search.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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

describe("scan documentation", () => {
  test("README documents the scan subcommand and action", () => {
    const readme = readFileSync(
      join(__dirname, "../../security-scanner/README.md"),
      "utf8",
    );
    expect(readme).toContain("scan");
    expect(readme).toContain("[secret_scanning]");
    expect(readme).toContain("[code_scanning]");
    expect(readme).toContain("action.yml");
  });

  test("docs content documents the scan subcommand and action", () => {
    const docsDir = join(__dirname, "../content");
    const configuration = readFileSync(
      join(docsDir, "configuration.md"),
      "utf8",
    );
    const setup = readFileSync(join(docsDir, "setup.md"), "utf8");
    expect(configuration).toContain("scan");
    expect(configuration).toContain("[secret_scanning]");
    expect(configuration).toContain("[code_scanning]");
    expect(setup).toContain("scan");
    expect(setup).toContain("action.yml");
  });

  test("action.yml exists at the repo root and is a composite action", () => {
    const action = readFileSync(join(__dirname, "../../../action.yml"), "utf8");
    expect(action).toContain("using: composite");
    expect(action).toContain("scan");
    // Inputs reach the shell only via env:, never interpolated into run:.
    expect(action).toContain("INPUT_KIND:");
    expect(action).toContain('"$INPUT_KIND"');
    const scanScript = action
      .slice(action.indexOf("run: |"))
      .split("\n")
      .slice(1)
      .join("\n");
    expect(scanScript).not.toContain("${{");
    // The action bundle is installed with scripts disabled, its own CLI is
    // invoked by path, binaries download by default, and base is fetched.
    expect(action).toContain(
      'bun install --cwd "$GITHUB_ACTION_PATH" --ignore-scripts',
    );
    expect(action).toContain(
      '"$GITHUB_ACTION_PATH/apps/security-scanner/src/cli.ts"',
    );
    expect(action).toContain("args+=(--download-binaries)");
    expect(action).toContain("git fetch");
  });

  test("scan docs use a runnable file list and valid TOML/JSON claims", () => {
    const readme = readFileSync(
      join(__dirname, "../../security-scanner/README.md"),
      "utf8",
    );
    const configuration = readFileSync(
      join(__dirname, "../content/configuration.md"),
      "utf8",
    );
    for (const doc of [readme, configuration]) {
      expect(doc).not.toContain('"src/a.ts\\nsrc/b.ts"');
      expect(doc).toContain("printf 'src/a.ts\\nsrc/b.ts'");
      expect(doc).toContain("valid JSON document");
    }
    expect(configuration).toContain(
      'policy = { mode = "fallback-tree", fatal_severities',
    );
    expect(configuration).not.toContain(
      '\nfatal_severities = ["malware", "critical", "high"]\n',
    );
  });
});
