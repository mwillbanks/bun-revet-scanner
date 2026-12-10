import { mkdir } from "node:fs/promises";
import { resolve, dirname, posix } from "node:path";
import { pages, normalizeBase, pagePath } from "../src/pages.ts";
import type { SearchPage } from "../src/search.ts";

const project = resolve(import.meta.dirname, "..");
const origin = "https://docs.invalid";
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
  title: string,
  slug: string,
  body: string,
  base: string,
  intro = "",
): string {
  const sections = new Map<string, (typeof pages)[number][]>();
  for (const page of pages) {
    const group = sections.get(page.section) ?? [];
    group.push(page);
    sections.set(page.section, group);
  }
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
  <meta name="description" content="Bun Revet Scanner installation and security policy documentation">
  <title>${Bun.escapeHTML(title)} · Bun Revet Scanner</title>
  <link rel="icon" href="${base}assets/logo.svg" type="image/svg+xml">
  <link rel="stylesheet" href="${base}assets/style.css">
  <script type="module" src="${base}assets/client.js"></script>
</head>
<body>
  <a class="skip" href="#content">Skip to content</a>
  <header class="site-header"><div class="site-header-inner">
    <a class="brand" href="${base}"><img src="${base}assets/logo.svg" width="44" height="33" alt="">Bun Revet Scanner</a>
    <a href="https://github.com/mwillbanks/bun-revet-scanner">GitHub</a>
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
  await Promise.all(
    ["style.css", "logo.svg", "hero.svg"].map((asset) =>
      Bun.write(
        resolve(out, "assets", asset),
        Bun.file(resolve(project, "src", asset)),
      ),
    ),
  );
  for (const page of pages) {
    const file =
      page.slug === "releases"
        ? resolve(project, page.file)
        : resolve(project, "content", page.file);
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
    await Bun.write(
      destination,
      renderPage(page.title, page.slug, body, base, intro),
    );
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
      `# ${page.title}\n\nSource: ${pagePath(base, page.slug)}\n\n${source}`,
    );
  }
  await Bun.write(resolve(out, "search.json"), JSON.stringify(index));
  await Bun.write(
    resolve(out, "llms.txt"),
    `# Bun Revet Scanner\n\n${pages.map((page) => `- [${page.title}](${base}${page.slug || "index"}.md)`).join("\n")}\n`,
  );
  await Bun.write(resolve(out, "llms-full.txt"), markdown.join("\n\n---\n\n"));
  await Bun.write(resolve(out, ".nojekyll"), "");
}

if (import.meta.main) await buildDocs();
