import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { normalizeBase } from "../src/pages.ts";
import { mdxPlugin } from "./mdx-plugin.ts";

const project = resolve(import.meta.dirname, "..");

export interface BuildOptions {
  base?: string;
  outDir?: string;
}

export async function buildDocs(options: BuildOptions = {}): Promise<void> {
  const base = normalizeBase(
    options.base ?? Bun.env.REVET_SCANNER_DOCS_BASE ?? "/",
  );
  const out = resolve(
    options.outDir ??
      Bun.env.REVET_SCANNER_DOCS_OUT ??
      resolve(project, "dist"),
  );
  const scratchRoot = resolve(project, ".output");
  await mkdir(scratchRoot, { recursive: true });
  const scratch = await mkdtemp(join(scratchRoot, "compile-"));
  const stage = join(scratch, "site");
  await mkdir(join(stage, "assets"), { recursive: true });
  const defines = {
    "process.env.NODE_ENV": JSON.stringify("production"),
    "process.env.REVET_SCANNER_DOCS_BASE": JSON.stringify(base),
  };
  try {
    const css = Bun.spawn(
      [
        process.execPath,
        "run",
        "tailwindcss",
        "-i",
        "app/styles.css",
        "-o",
        join(stage, "assets/style.css"),
        "--minify",
      ],
      { cwd: project, stdout: "pipe", stderr: "pipe" },
    );
    const [client, server, cssExit] = await Promise.all([
      Bun.build({
        entrypoints: [resolve(project, "app/client.tsx")],
        target: "browser",
        outdir: join(stage, "assets"),
        splitting: true,
        minify: true,
        naming: "client.js",
        publicPath: base + "assets/",
        define: defines,
        plugins: [mdxPlugin],
      }),
      Bun.build({
        entrypoints: [resolve(project, "scripts/render.tsx")],
        target: "bun",
        packages: "external",
        outdir: scratch,
        naming: "render.js",
        define: defines,
        plugins: [mdxPlugin],
      }),
      css.exited,
    ]);
    if (!client.success || !server.success || cssExit !== 0) {
      const cssError = await new Response(css.stderr).text();
      throw new AggregateError(
        [...client.logs, ...server.logs, new Error(cssError)],
        "Documentation compilation failed",
      );
    }
    await Promise.all([
      ...["logo.svg", "hero.svg"].map((asset) =>
        Bun.write(
          join(stage, "assets", asset),
          Bun.file(resolve(project, "src", asset)),
        ),
      ),
      Bun.write(
        join(stage, "assets", "social-preview.png"),
        Bun.file(resolve(project, "../../.github/social-preview.png")),
      ),
    ]);
    const render = Bun.spawn(
      [process.execPath, join(scratch, "render.js"), stage],
      {
        cwd: project,
        env: { ...process.env, REVET_SCANNER_DOCS_BASE: base },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [renderOut, renderError, renderExit] = await Promise.all([
      new Response(render.stdout).text(),
      new Response(render.stderr).text(),
      render.exited,
    ]);
    if (renderExit !== 0)
      throw new Error(
        "Documentation prerender failed: " + renderError + renderOut,
      );
    await rm(out, { recursive: true, force: true });
    await cp(stage, out, { recursive: true });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) await buildDocs();
