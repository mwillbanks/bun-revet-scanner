import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyBuild } from "../scripts/verify-build.ts";
import { pages } from "../src/pages.ts";

test("prerenders Fumadocs for root and GitHub Pages bases", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "revet-docs-"));
  try {
    for (const [name, base] of [
      ["root", "/"],
      ["pages", "/bun-revet-scanner/"],
    ] as const) {
      const outDir = join(temporary, name);
      const build = Bun.spawn([process.execPath, "scripts/build.ts"], {
        cwd: join(__dirname, ".."),
        env: {
          ...process.env,
          REVET_SCANNER_DOCS_BASE: base,
          REVET_SCANNER_DOCS_OUT: outDir,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [exit, stderr] = await Promise.all([
        build.exited,
        new Response(build.stderr).text(),
      ]);
      expect(exit, stderr).toBe(0);
      await verifyBuild({ base, outDir });
      const home = await Bun.file(join(outDir, "index.html")).text();
      expect(home).toContain("Bun dependency, secret, and code scanning.");
      expect(home).toContain(base + "assets/hero.svg");
      expect(home).toContain(base + "manifest.webmanifest");
      expect(home).toContain("github.com/mwillbanks/bun-revet-scanner");
      expect(home).toContain('aria-label="GitHub"');
      expect(home).toContain('aria-label="Toggle Theme"');
      const setup = await Bun.file(join(outDir, "setup/index.html")).text();
      expect(setup).toContain("Noninteractive init flags");
      expect(setup).toContain("--telemetry-endpoint");
      const hooks = await Bun.file(join(outDir, "hooks/index.html")).text();
      expect(hooks).toContain("lefthook");
      expect(hooks).toContain("lint-staged");
      const search = await Bun.file(join(outDir, "search.json")).json();
      expect(search.type).toBe("advanced");
      const sitemap = await Bun.file(join(outDir, "sitemap.xml")).text();
      const agentIndex = await Bun.file(join(outDir, "llms.txt")).text();
      const descriptions = new Set<string>();
      const titles = new Set<string>();
      for (const { slug, file } of pages) {
        const route = slug ? slug + "/" : "";
        const url = "https://mwillbanks.github.io/bun-revet-scanner/" + route;
        const html = await Bun.file(join(outDir, slug, "index.html")).text();
        const description = html.match(
          /<meta name="description" content="([^"]+)"/,
        )?.[1];
        expect(description).toBeDefined();
        const content = await Bun.file(
          join(__dirname, "../content", file),
        ).text();
        expect(description).toBe(
          content.match(/^description: "([^"]+)"/m)?.[1],
        );
        descriptions.add(description!);
        const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
        expect(title).toBeDefined();
        titles.add(title!);
        expect(html).toContain("<h1");
        expect(html).toContain('rel="canonical" href="' + url + '"');
        expect(html).toContain('property="og:url" content="' + url + '"');
        expect(html).toContain(
          'name="twitter:card" content="summary_large_image"',
        );
        expect(html).toContain('name="twitter:title"');
        expect(html).toContain('property="og:site_name"');
        expect(html).toContain(
          'name="robots" content="max-image-preview:large"',
        );
        const structured = html.match(
          /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
        )?.[1];
        expect(structured).toBeDefined();
        expect(JSON.parse(structured!)["@context"]).toBe("https://schema.org");
        expect(html).toContain(base + "assets/client.js");
        expect(sitemap).toContain("<loc>" + url + "</loc>");
        expect(agentIndex).toContain(file);
      }
      expect(descriptions.size).toBe(pages.length);
      expect(titles.size).toBe(pages.length);
      expect(sitemap.match(/<loc>/g)).toHaveLength(pages.length);
      const manifest = await Bun.file(
        join(outDir, "manifest.webmanifest"),
      ).json();
      expect(manifest.start_url).toBe(base);
      const png = new DataView(
        await Bun.file(join(outDir, "assets/social-preview.png")).arrayBuffer(),
      );
      expect(png.getUint32(0)).toBe(0x89504e47);
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
