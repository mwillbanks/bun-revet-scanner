import { DocsBody, DocsPage } from "fumadocs-ui/layouts/docs/page";
import defaultMdxComponents from "fumadocs-ui/mdx";
import { TypeTable } from "fumadocs-ui/components/type-table";
import { pages } from "../src/pages.ts";
import { base } from "../lib/site.ts";
import type { DocPage } from "../lib/source.ts";

function docHref(href: string | undefined): string | undefined {
  if (!href) return href;
  const match = /(?:^|\/)([^/#]+)\.md(#.*)?$/.exec(href);
  if (!match) return href;
  const target = pages.find(
    (page) => page.file.split("/").at(-1) === match[1] + ".md",
  );
  return target
    ? base + (target.slug ? target.slug + "/" : "") + (match[2] ?? "")
    : href;
}

export function Article({ page }: { page: DocPage }) {
  const Content = page.data.body;
  const Anchor = defaultMdxComponents.a;
  return (
    <DocsPage toc={page.data.toc}>
      <DocsBody>
        <Content
          components={{
            ...defaultMdxComponents,
            a: ({ href, ...props }) => (
              <Anchor {...props} href={docHref(href)} />
            ),
          }}
        />
        {page.path === "setup.md" && (
          <section aria-labelledby="init-options">
            <h2 id="init-options">Noninteractive init flags</h2>
            <TypeTable
              type={{
                "--yes": {
                  description: "Apply choices without a terminal.",
                  type: "boolean",
                  default: "false",
                },
                "--dry-run": {
                  description: "Preview choices without writing files.",
                  type: "boolean",
                  default: "false",
                },
                "--adapters": {
                  description: "Comma-separated dependency providers.",
                  type: "socket | osv | npm",
                },
                "--policy": {
                  description: "Dependency decision policy.",
                  type: "fallback-tree | quorum | all-required | any",
                },
                "--quorum": {
                  description: "Required provider count under quorum policy.",
                  type: "positive integer",
                },
                "--secret-adapters": {
                  description: "Enabled secret adapters.",
                  type: "comma-separated names",
                },
                "--code-adapters": {
                  description: "Enabled code adapters.",
                  type: "comma-separated names",
                },
                "--telemetry-endpoint": {
                  description: "Enable OTLP export to an HTTPS URL.",
                  type: "https URL",
                },
                "--no-telemetry": {
                  description: "Disable OTLP export.",
                  type: "boolean",
                },
                "--intent": {
                  description: "Set up optional Agent Skills.",
                  type: "boolean",
                },
              }}
            />
          </section>
        )}
      </DocsBody>
    </DocsPage>
  );
}
