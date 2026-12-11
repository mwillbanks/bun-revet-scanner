import { mkdir } from "node:fs/promises";
import { resolve, dirname, posix } from "node:path";
import {
  pages,
  normalizeBase,
  pagePath,
  site,
  type DocsPage,
} from "../src/pages.ts";
import type { SearchPage } from "../src/search.ts";

const project = resolve(import.meta.dirname, "..");
const origin = "https://docs.invalid";
const socialImage = {
  file: "social-preview.png",
  width: 1280,
  height: 640,
  alt: "Bun Revet Scanner. Install-time dependency checks, secret and code scanning. Two interlocking blocks frame a dependency being scanned.",
} as const;

const sections = new Map<string, DocsPage[]>();
for (const page of pages) {
  const group = sections.get(page.section) ?? [];
  group.push(page);
  sections.set(page.section, group);
}

function canonical(slug: string): string {
  return new URL(pagePath("", slug), site.url).href;
}

function renderMetadata(page: DocsPage): string {
  const url = canonical(page.slug);
  const title = page.slug
    ? `${page.title} · ${site.name}`
    : `${site.name} · Dependency, Secret & Code Scanning`;
  const image = new URL(`assets/${socialImage.file}`, site.url).href;
  const structuredData = page.slug
    ? {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Overview",
            item: site.url,
          },
          { "@type": "ListItem", position: 2, name: page.title, item: url },
        ],
      }
    : {
        "@graph": [
          { "@type": "WebSite", name: site.name, url: site.url },
          {
            "@type": "SoftwareApplication",
            name: site.name,
            url: site.url,
            description: site.description,
            applicationCategory: "DeveloperApplication",
            softwareRequirements: "Bun 1.4.5 or later",
            license: `${site.repository}/blob/main/LICENSE`,
            sameAs: [site.repository, site.npm],
          },
        ],
      };
  const json = JSON.stringify({
    "@context": "https://schema.org",
    ...structuredData,
  }).replaceAll("<", "\\u003c");
  const tags = [
    ["name", "description", page.description],
    ["name", "robots", "max-image-preview:large"],
    ["property", "og:type", "website"],
    ["property", "og:site_name", site.name],
    ["property", "og:title", title],
    ["property", "og:description", page.description],
    ["property", "og:url", url],
    ["property", "og:image", image],
    ["property", "og:image:type", "image/png"],
    ["property", "og:image:width", socialImage.width],
    ["property", "og:image:height", socialImage.height],
    ["property", "og:image:alt", socialImage.alt],
    ["name", "twitter:card", "summary_large_image"],
    ["name", "twitter:title", title],
    ["name", "twitter:description", page.description],
    ["name", "twitter:image", image],
    ["name", "twitter:image:alt", socialImage.alt],
  ];
  return `<title>${Bun.escapeHTML(title)}</title>
  <link rel="canonical" href="${url}">
  ${tags
    .map(
      ([attribute, key, content]) =>
        `<meta ${attribute}="${key}" content="${Bun.escapeHTML(String(content))}">`,
    )
    .join("\n  ")}
  <script type="application/ld+json">${json}</script>`;
}
export interface BuildOptions {
  base?: string;
  outDir?: string;
}

export async function rewriteContent(
  html: string,
  slug: string,
  base: string,
): Promise<string> {
  let failure: Error | undefined;
  const current = new URL(pagePath(base, slug), origin);
  const response = new HTMLRewriter()
    .on("a[href]", {
      element(element) {
        const href = element.getAttribute("href") ?? "";
        if (/^(https?:|mailto:)/i.test(href)) return;
        if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) {
          failure = new Error(`Unsupported documentation link: ${href}`);
          return;
        }
        let normalized = href;
        if (/\.md(?:#.*)?$/.test(href)) {
          const [file, hash] = href.split("#");
          const target = pages.find(
            (page) => posix.basename(page.file) === posix.basename(file ?? ""),
          );
          if (!target) {
            failure = new Error(`Unknown documentation page: ${href}`);
            return;
          }
          normalized = pagePath(base, target.slug) + (hash ? `#${hash}` : "");
        } else if (href.startsWith("/") && !href.startsWith(base)) {
          normalized = base + href.replace(/^\/+/, "");
        }
        const destination = new URL(normalized, current);
        const valid = pages.some(
          (page) => destination.pathname === pagePath(base, page.slug),
        );
        if (!valid) {
          failure = new Error(`Unknown documentation route: ${href}`);
          return;
        }
        element.setAttribute("href", destination.pathname + destination.hash);
      },
    })
    .transform(new Response(html));
  const rewritten = await response.text();
  if (failure) throw failure;
  return rewritten;
}

export function renderPage(
  page: DocsPage,
  body: string,
  base: string,
  intro = "",
): string {
  const { slug } = page;
  const nav = [...sections.entries()]
    .map(
      ([section, group]) =>
        `<h2 class="nav-section">${Bun.escapeHTML(section)}</h2><ul>${group
          .map(
            (page) =>
              `<li><a href="${pagePath(base, page.slug)}"${page.slug === slug ? ' aria-current="page"' : ""}>${Bun.escapeHTML(page.title)}</a></li>`,
          )
          .join("")}</ul>`,
    )
    .join("");
  return `<!doctype html>
<html lang="en" data-base="${base}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  ${renderMetadata(page)}
  <link rel="icon" href="${base}assets/logo.svg" type="image/svg+xml">
  <link rel="stylesheet" href="${base}assets/style.css">
  <script type="module" src="${base}assets/client.js"></script>
</head>
<body>
  <a class="skip" href="#content">Skip to content</a>
  <header class="site-header"><div class="site-header-inner">
    <a class="brand" href="${base}"><img src="${base}assets/logo.svg" width="44" height="33" alt="">Bun Revet Scanner</a>
    <a href="${site.repository}">GitHub</a>
  </div></header>
  <div class="layout${slug ? "" : " layout-home"}">
    <aside>
      <section aria-label="Documentation search">
        <label for="search">Search documentation</label>
        <input id="search" type="search" autocomplete="off" aria-controls="search-results" aria-describedby="search-status">
        <p id="search-status" role="status"></p>
        <ul id="search-results"></ul>
        <noscript>Use the navigation to browse documentation.</noscript>
      </section>
      <nav aria-label="Documentation">${nav}</nav>
    </aside>
    <main id="content">
      ${
        slug
          ? ""
          : `<section class="home-hero" aria-labelledby="bun-revet-scanner">
        <div class="hero-copy">${intro}</div>
        <img class="hero-art" src="${base}assets/hero.svg" width="740" height="590" alt="A scan crosses a recessed dependency between two interlocking blocks before the route continues to Bun.">
      </section>`
      }
      ${body}
      <footer>
        <a href="${base}${slug || "index"}.md">Markdown</a>
        <a href="${base}llms.txt">Agent index</a>
        <a href="${base}llms-full.txt">Complete documentation</a>
      </footer>
    </main>
  </div>
</body>
</html>`;
}

export async function buildDocs(options: BuildOptions = {}): Promise<void> {
  const base = normalizeBase(
    options.base ?? Bun.env.REVET_SCANNER_DOCS_BASE ?? "/",
  );
  const out = resolve(options.outDir ?? resolve(project, "dist"));
  const index: SearchPage[] = [];
  const markdown: string[] = [];
  await mkdir(resolve(out, "assets"), { recursive: true });
  const result = await Bun.build({
    entrypoints: [resolve(project, "src/client.ts")],
    outdir: resolve(out, "assets"),
    target: "browser",
    minify: true,
    naming: "client.js",
  });
  if (!result.success)
    throw new AggregateError(result.logs, "Documentation asset build failed");
  await Promise.all([
    ...["style.css", "logo.svg", "hero.svg"].map((asset) =>
      Bun.write(
        resolve(out, "assets", asset),
        Bun.file(resolve(project, "src", asset)),
      ),
    ),
    Bun.write(
      resolve(out, "assets", socialImage.file),
      Bun.file(resolve(project, "../../.github", socialImage.file)),
    ),
  ]);
  for (const page of pages) {
    const file = resolve(project, "content", page.file);
    const source = await Bun.file(file).text();
    const render = (markdown: string) =>
      rewriteContent(
        Bun.markdown.html(markdown, {
          headings: { ids: true },
          noHtmlBlocks: true,
          noHtmlSpans: true,
        }),
        page.slug,
        base,
      );
    // The opening section is the hero copy on the home page.
    const split = page.slug ? 0 : source.search(/^## /m);
    const intro =
      split === 0
        ? ""
        : await render(split < 0 ? source : source.slice(0, split));
    const body = await render(split < 0 ? "" : source.slice(split));
    const destination = resolve(out, page.slug, "index.html");
    await mkdir(dirname(destination), { recursive: true });
    await Bun.write(destination, renderPage(page, body, base, intro));
    await Bun.write(resolve(out, `${page.slug || "index"}.md`), source);
    let text = "";
    await new HTMLRewriter()
      .on("body", {
        text(chunk) {
          text += chunk.text;
        },
      })
      .transform(new Response(`<body>${intro}${body}</body>`))
      .text();
    index.push({
      title: page.title,
      url: pagePath(base, page.slug),
      text: text.replace(/\s+/g, " ").trim(),
    });
    markdown.push(
      `# ${page.title}\n\nSource: ${canonical(page.slug)}\n\n${source}`,
    );
  }
  await Bun.write(resolve(out, "search.json"), JSON.stringify(index));
  const agentSections = [...sections].map(
    ([section, group]) =>
      `## ${section}\n\n${group
        .map((page) => {
          const url = new URL(`${page.slug || "index"}.md`, site.url).href;
          return `- [${page.title}](${url}): ${page.description}`;
        })
        .join("\n")}`,
  );
  await Bun.write(
    resolve(out, "llms.txt"),
    `# ${site.name}\n\n> ${site.description}\n\n${agentSections.join("\n\n")}\n\n## Resources\n\n- [Complete documentation](${site.url}llms-full.txt)\n- [Source code](${site.repository})\n- [npm package](${site.npm})\n`,
  );
  await Bun.write(
    resolve(out, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages
      .map(
        (page) =>
          `  <url><loc>${Bun.escapeHTML(canonical(page.slug))}</loc></url>`,
      )
      .join("\n")}\n</urlset>\n`,
  );
  await Bun.write(resolve(out, "llms-full.txt"), markdown.join("\n\n---\n\n"));
  await Bun.write(resolve(out, ".nojekyll"), "");
}

if (import.meta.main) await buildDocs();
