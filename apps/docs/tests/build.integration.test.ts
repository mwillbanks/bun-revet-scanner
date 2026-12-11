import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildDocs } from "../scripts/build.ts";
import { verifyBuild } from "../scripts/verify-build.ts";
import { pages } from "../src/pages.ts";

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
      const siteUrl = "https://mwillbanks.github.io/bun-revet-scanner/";
      const imageUrl = `${siteUrl}assets/social-preview.png`;
      const sitemap = await Bun.file(join(outDir, "sitemap.xml")).text();
      const agentIndex = await Bun.file(join(outDir, "llms.txt")).text();
      const descriptions = new Set<string>();
      for (const { slug } of pages) {
        const url = slug ? `${siteUrl}${slug}/` : siteUrl;
        const html = await Bun.file(join(outDir, slug, "index.html")).text();
        const description = html.match(
          /<meta name="description" content="([^"]+)">/,
        )?.[1];
        expect(description).toBeDefined();
        descriptions.add(description!);
        expect(html).toContain(`<link rel="canonical" href="${url}">`);
        expect(html).toContain(`property="og:url" content="${url}"`);
        expect(html).toContain(`property="og:image" content="${imageUrl}"`);
        expect(html).toContain(
          `property="og:description" content="${description}"`,
        );
        expect(html).toContain(
          'name="twitter:card" content="summary_large_image"',
        );
        expect(html).toContain(`name="twitter:image" content="${imageUrl}"`);
        const jsonLd = html.match(
          /<script type="application\/ld\+json">(.+?)<\/script>/,
        )?.[1];
        expect(JSON.parse(jsonLd!)).toMatchObject(
          slug
            ? {
                "@type": "BreadcrumbList",
                itemListElement: [
                  { position: 1, item: siteUrl },
                  { position: 2, item: url },
                ],
              }
            : {
                "@graph": [
                  { "@type": "WebSite", url: siteUrl },
                  { "@type": "SoftwareApplication", url: siteUrl },
                ],
              },
        );
        expect(sitemap).toContain(`<loc>${url}</loc>`);
        expect(agentIndex).toContain(`(${siteUrl}${slug || "index"}.md)`);
      }
      expect(descriptions.size).toBe(pages.length);
      expect(sitemap.match(/<loc>/g)).toHaveLength(pages.length);
      const png = new DataView(
        await Bun.file(join(outDir, "assets/social-preview.png")).arrayBuffer(),
      );
      expect(png.getUint32(0)).toBe(0x89504e47);
      expect(png.getUint32(16)).toBe(1280);
      expect(png.getUint32(20)).toBe(640);
      expect(home).toContain('property="og:image:width" content="1280"');
      expect(home).toContain('property="og:image:height" content="640"');
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
