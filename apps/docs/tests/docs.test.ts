import { describe, expect, test } from "bun:test";
import { renderPage, rewriteContent } from "../scripts/build.ts";
import { normalizeBase, pagePath, pages } from "../src/pages.ts";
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
  test("groups navigation by section in registry order", () => {
    const html = renderPage(
      "Secret scanning",
      "scanning/secrets",
      "<h1>Secret scanning</h1>",
      "/bun-revet-scanner/",
    );
    expect(html).toContain('href="/bun-revet-scanner/setup/"');
    expect(html).toContain('href="/bun-revet-scanner/scanning/secrets/"');
    expect(html).toContain(
      'href="/bun-revet-scanner/scanning/secrets/" aria-current="page"',
    );
    const headings = [
      "Start",
      "Scanning",
      "Configuration",
      "Extending",
      "Support",
    ].map((section) => `<h2 class="nav-section">${section}</h2>`);
    for (const heading of headings) expect(html).toContain(heading);
    const positions = headings.map((heading) => html.indexOf(heading));
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    // Dependency providers sits under Scanning, after Dependency scanning.
    const scanning = html.indexOf(headings[1]!);
    const configuration = html.indexOf(headings[2]!);
    const providers = html.indexOf('href="/bun-revet-scanner/providers/"');
    const dependencies = html.indexOf(
      'href="/bun-revet-scanner/scanning/dependencies/"',
    );
    expect(scanning).toBeLessThan(dependencies);
    expect(dependencies).toBeLessThan(providers);
    expect(providers).toBeLessThan(configuration);
  });
  test("registers the three scanning pages with unique basenames", () => {
    expect(pages).toContainEqual({
      slug: "scanning/dependencies",
      title: "Dependency scanning",
      file: "scanning/dependencies.md",
      section: "Scanning",
    });
    expect(pages).toContainEqual({
      slug: "scanning/secrets",
      title: "Secret scanning",
      file: "scanning/secrets.md",
      section: "Scanning",
    });
    expect(pages).toContainEqual({
      slug: "scanning/code",
      title: "Code scanning",
      file: "scanning/code.md",
      section: "Scanning",
    });
    expect(pages.find((page) => page.slug === "providers")).toMatchObject({
      title: "Dependency providers",
      section: "Scanning",
    });
    expect(pages.find((page) => page.slug === "")).toMatchObject({
      section: "Start",
    });
    expect(pages.find((page) => page.slug === "plugins")).toMatchObject({
      section: "Extending",
    });
    expect(pages.find((page) => page.slug === "troubleshooting")).toMatchObject(
      { section: "Support" },
    );
    const basenames = pages.map((page) => page.file.split("/").at(-1));
    expect(new Set(basenames).size).toBe(basenames.length);
  });
  test("rewrites links to nested scanning pages by basename", async () => {
    expect(
      await rewriteContent(
        '<a href="secrets.md#github-action">Secrets</a>',
        "",
        "/",
      ),
    ).toContain('href="/scanning/secrets/#github-action"');
    expect(
      await rewriteContent(
        '<a href="scanning/code.md">Code</a>',
        "scanning/secrets",
        "/bun-revet-scanner/",
      ),
    ).toContain('href="/bun-revet-scanner/scanning/code/"');
  });
  test("new scanning pages document their kinds and homepage covers all three", () => {
    const docsDir = join(__dirname, "../content");
    const secrets = readFileSync(join(docsDir, "scanning/secrets.md"), "utf8");
    const code = readFileSync(join(docsDir, "scanning/code.md"), "utf8");
    const dependencies = readFileSync(
      join(docsDir, "scanning/dependencies.md"),
      "utf8",
    );
    const home = readFileSync(join(docsDir, "index.md"), "utf8");
    expect(secrets).toContain("scan --kind secrets");
    expect(secrets).toContain("[secret_scanning]");
    expect(secrets).toContain("--download-binaries");
    expect(code).toContain("scan --kind code");
    expect(code).toContain("[code_scanning]");
    expect(code).toContain("--download-binaries");
    expect(dependencies).toContain("scan --kind deps");
    expect(dependencies).toContain("fail_mode");
    expect(home).toContain("three scanners");
    expect(home).toContain("(dependencies.md)");
    expect(home).toContain("(secrets.md)");
    expect(home).toContain("(code.md)");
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
      .split("\n      shell: bash")[0]!;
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
    // A single refspec fetch populates the origin/<branch> remote-tracking
    // ref; the removed --unshallow/branch/depth fetch chain is gone.
    expect(action).toContain(
      'git fetch --no-tags origin "+refs/heads/$base_branch:refs/remotes/origin/$base_branch"',
    );
    expect(action).not.toContain("--unshallow");
    expect(action).not.toContain("--depth=1000000");
    expect(action.match(/git fetch/g)).toHaveLength(1);
    // Full refs are normalized before fetching (refs/heads/main -> main),
    // FETCH_HEAD/origin/<branch> are accepted after the fetch, and the
    // download flag is skipped for alternative/custom-only configs.
    expect(action).toContain('base_branch="${INPUT_BASE#refs/heads/}"');
    expect(action).not.toContain("+refs/heads/$INPUT_BASE");
    expect(action).toContain("FETCH_HEAD");
    expect(action).toContain('"origin/$base_branch^{commit}"');
    expect(action).toContain("grep -Eq 'betterleaks|opengrep'");
    // Marketplace description (<125 chars), SARIF upload and annotations.
    expect(action).toContain(
      'description: "Scan code, secrets, and dependencies and upload SARIF results to GitHub code scanning."',
    );
    expect(action).toContain("upload-sarif:");
    expect(action).toContain("annotate:");
    expect(action.match(/default: "true"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(action).toContain("INPUT_ANNOTATE:");
    expect(action).toContain('if [ "$INPUT_ANNOTATE" = "true" ]; then');
    expect(action).toContain("args+=(--annotate)");
    expect(action).toContain("id: scan");
    expect(action).toContain("status=$?");
    expect(action).toContain('echo "exit-code=$status" >> "$GITHUB_OUTPUT"');
    // Stale SARIF is removed before the CLI runs (two-invocation guard).
    const rmIndex = action.indexOf(
      'rm -f "$GITHUB_WORKSPACE/revet-results.sarif"',
    );
    expect(rmIndex).toBeGreaterThan(-1);
    expect(rmIndex).toBeLessThan(
      action.indexOf('"$GITHUB_ACTION_PATH/apps/security-scanner/src/cli.ts"'),
    );
    // Upload step: warn-and-continue, guarded, per-kind category.
    expect(action).toContain("id: upload");
    expect(action).toContain("uses: github/codeql-action/upload-sarif@v3");
    expect(action).toContain("continue-on-error: true");
    expect(action).toContain("sarif_file: revet-results.sarif");
    expect(action).toContain("category: bun-revet-scanner-${{ inputs.kind }}");
    expect(action).toContain("inputs.upload-sarif == 'true'");
    expect(action).toContain("inputs.format != 'json'");
    expect(action).toContain("hashFiles('revet-results.sarif') != ''");
    expect(action).toContain("steps.upload.outcome == 'failure'");
    expect(action).toContain("security-events: write");
    // Deferred fail: fatal findings fail the job even if upload ran/failed.
    expect(action).toContain("always()");
    expect(action).toContain("steps.scan.outputs.exit-code != ''");
    expect(action).toContain("steps.scan.outputs.exit-code != '0'");
  });

  test("action output claims are qualified by format", () => {
    const docsDir = join(__dirname, "../content");
    const readme = readFileSync(
      join(__dirname, "../../security-scanner/README.md"),
      "utf8",
    );
    const configuration = readFileSync(
      join(docsDir, "configuration.md"),
      "utf8",
    );
    const setup = readFileSync(join(docsDir, "setup.md"), "utf8");
    for (const doc of [readme, configuration, setup]) {
      expect(doc).not.toContain("writes SARIF to `revet-results.sarif`");
      expect(doc).toContain("SARIF with the default `sarif` format");
      expect(doc).toContain("a JSON document with `format: json`");
    }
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
