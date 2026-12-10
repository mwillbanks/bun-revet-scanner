import { buildMultiRunSarif } from "./sarif.ts";
import { loadCodeAdapter } from "./code-adapters/index.ts";
import type {
  CodeScanAdapter,
  CodeScanFinding,
  CodeScanInput,
  CodeScanResult,
} from "./code-adapter.ts";
import {
  codeScanningConfig,
  enabledCodeAdapters,
  type ScannerConfig,
} from "./config.ts";

export type CodeScanKind = "secrets" | "code";

export interface CodeScanOptions {
  kind: CodeScanKind;
  changedBase?: string;
  format: "sarif" | "json" | "both";
  output?: string;
  downloadBinaries?: boolean;
  failOnFindings?: boolean;
}

export interface CodeScanOutput {
  findings: CodeScanFinding[];
  sarif: unknown;
  complete: boolean;
  failOnFindings: boolean;
}

export interface ScanDeps {
  loadAdapter?: (
    name: string,
    kind: CodeScanKind,
    module?: string,
  ) => Promise<CodeScanAdapter>;
  diagnostic?: (message: string) => void;
  clock?: { now(): number };
}

async function defaultGit(args: string[]): Promise<string> {
  const proc = Bun.spawn(["git", ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0)
    throw new Error(`git failed: ${stderr.trim() || stdout.trim()}`);
  return stdout;
}

/**
 * Changed files between `<base>` and HEAD (merge-base semantics), excluding
 * deleted files. Sorted, deduplicated.
 */
export async function resolveChangedFiles(
  repoRoot: string,
  base: string,
  git: (args: string[]) => Promise<string> = defaultGit,
): Promise<string[]> {
  const stdout = await git([
    "-C",
    repoRoot,
    "diff",
    "--name-only",
    "--diff-filter=d",
    `${base}...HEAD`,
  ]);
  return [
    ...new Set(
      stdout
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ].sort();
}

function dedupe(findings: CodeScanFinding[]): CodeScanFinding[] {
  const seen = new Set<string>();
  const result: CodeScanFinding[] = [];
  for (const finding of findings) {
    const key = [
      finding.tool,
      finding.ruleId,
      finding.file,
      finding.line ?? "",
      finding.column ?? "",
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(finding);
  }
  return result;
}

export async function scanCode(
  kind: CodeScanKind,
  input: CodeScanInput,
  config: ScannerConfig,
  deps: ScanDeps = {},
): Promise<CodeScanOutput> {
  const kindConfig = codeScanningConfig(config, kind);
  const policy = kindConfig.policy;
  const diagnostic = deps.diagnostic ?? (() => {});
  const loadAdapter = deps.loadAdapter ?? loadCodeAdapter;
  const enabled = enabledCodeAdapters(config, kind);
  interface Runner {
    name: string;
    adapter?: CodeScanAdapter;
    loadError?: string;
    timeoutMs: number;
    options: Record<string, unknown>;
  }
  // A load failure (e.g. an alternative adapter with no implementation) is a
  // failed runner for policy purposes, not a rejection of the whole scan:
  // fallback/quorum/any/all-required semantics then apply as usual.
  const runners: Runner[] = await Promise.all(
    enabled.map(async (name): Promise<Runner> => {
      const custom = kindConfig.adapters.custom.find(
        (item) => item.name === name,
      );
      const provider =
        custom ??
        (
          kindConfig.adapters as unknown as Record<
            string,
            { timeout_ms: number } | undefined
          >
        )[name];
      const timeoutMs =
        (provider as { timeout_ms?: number } | undefined)?.timeout_ms ?? 10000;
      const options = custom?.options ?? {};
      try {
        const adapter = await loadAdapter(name, kind, custom?.module);
        return { name, adapter, timeoutMs, options };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        diagnostic(`${name}: failed to load adapter: ${message}`);
        return { name, loadError: message, timeoutMs, options };
      }
    }),
  );

  // Collect findings alongside completeness.
  const perAdapterFindings = new Map<string, CodeScanFinding[]>();

  async function runAndCollect(name: string): Promise<boolean> {
    const runner = runners.find((item) => item.name === name);
    if (!runner || !runner.adapter) {
      perAdapterFindings.set(name, []);
      return false;
    }
    const abort = new AbortController();
    // Relay caller cancellation into the per-adapter controller.
    const onCallerAbort = () => abort.abort(input.signal.reason);
    if (input.signal.aborted) {
      abort.abort(input.signal.reason);
    } else {
      input.signal.addEventListener("abort", onCallerAbort, { once: true });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Hard timeout: race the scan against expiry so an adapter that ignores
    // the abort signal cannot hang the whole scan.
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(
          new Error(`${name}: scan timed out after ${runner!.timeoutMs}ms`),
        );
      }, runner.timeoutMs);
    });
    try {
      const scanPromise = runner.adapter.scan(
        {
          repoRoot: input.repoRoot,
          ...(input.files ? { files: input.files } : {}),
          signal: abort.signal,
          ...(input.spawn ? { spawn: input.spawn } : {}),
        },
        {
          options: runner.options,
          ...(input.spawn ? { spawn: input.spawn } : {}),
        },
        abort.signal,
      );
      const result = await Promise.race([scanPromise, timeoutPromise]);
      perAdapterFindings.set(name, result.findings);
      return result.complete;
    } catch (error) {
      diagnostic(
        `${name}: ${error instanceof Error ? error.message : String(error)}`,
      );
      perAdapterFindings.set(name, []);
      return false;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      input.signal.removeEventListener("abort", onCallerAbort);
    }
  }

  let satisfied = false;
  if (policy.mode === "fallback-tree") {
    const stages = policy.tree;
    const visited = new Set<string>();
    let stage = stages[0];
    while (stage && !visited.has(stage.id)) {
      visited.add(stage.id);
      const results = await Promise.all(stage.adapters.map(runAndCollect));
      satisfied =
        stage.require === "all"
          ? results.every(Boolean)
          : results.some(Boolean);
      if (satisfied || stage.on_failure === "apply_fail_mode") break;
      const nextId = stage.on_failure.slice("fallback_to:".length);
      stage = stages.find((item) => item.id === nextId);
    }
  } else {
    const results = await Promise.all(enabled.map(runAndCollect));
    if (policy.mode === "quorum") {
      satisfied = results.filter(Boolean).length >= policy.quorum_min;
    } else if (policy.mode === "all-required") {
      satisfied = results.every(Boolean);
    } else {
      satisfied = results.some(Boolean);
    }
  }

  const findings = dedupe([...perAdapterFindings.values()].flat());
  const runs = [...perAdapterFindings.entries()].map(
    ([name, adapterFindings]) => ({
      tool: { name, version: "1.0.0" },
      findings: adapterFindings,
    }),
  );
  const sarif = buildMultiRunSarif(runs);
  const fatal = new Set(policy.fatal_severities);
  const failOnFindings = findings.some((finding) =>
    fatal.has(finding.severity ?? "unknown"),
  );
  return {
    findings,
    sarif,
    complete: satisfied,
    failOnFindings,
  };
}

export interface FormatContext {
  kind: CodeScanKind;
  isAgent: boolean;
  isCI: boolean;
  interactive: boolean;
  output?: string;
}

export interface FormattedOutput {
  text: string;
  sarifOutput: string;
}

export function formatOutput(
  result: CodeScanResult,
  context: FormatContext,
  format: "sarif" | "json" | "both",
): FormattedOutput {
  const total = result.findings.length;
  const lines = result.findings.map(
    (finding) =>
      `${finding.severity?.toUpperCase() ?? "UNKNOWN"} ${finding.ruleId} ${finding.file}${finding.line !== undefined ? `:${finding.line}` : ""} — ${finding.description}`,
  );
  const summary = `${total} finding${total === 1 ? "" : "s"}`;
  const toolNames = [...new Set(result.findings.map((f) => f.tool))].join(", ");
  const text =
    format === "json"
      ? JSON.stringify({
          findings: result.findings,
          complete: result.complete,
          failOnFindings: result.failOnFindings ?? false,
          tools: [...new Set(result.findings.map((f) => f.tool))],
        })
      : format === "both"
        ? `${summary} (${toolNames || "no findings"})\n${lines.join("\n")}`
        : `${summary} (${toolNames || "no findings"})`;

  const forcePath = context.output;
  const toStdout =
    (context.isAgent || context.isCI || !context.interactive) && !forcePath;
  const sarifOutput = forcePath
    ? forcePath
    : toStdout
      ? "stdout"
      : `.revet/sarif/${context.kind}-${Date.now()}.sarif`;

  return { text, sarifOutput };
}

// ---------------------------------------------------------------------------
// deps kind
// ---------------------------------------------------------------------------

import {
  scanPackages,
  type ResolvedInput,
  type ScanDependencies,
} from "./coordinator.ts";
import { findingsToSarifResult } from "./sarif.ts";

export interface DepsScanOutput {
  findings: CodeScanFinding[];
  sarif: unknown;
  complete: boolean;
  failOnFindings: boolean;
}

/** Strips // and /* *\/ comments outside strings (bun.lock is JSONC). */
export function stripJsoncComments(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      if (i < text.length) out += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++; // skip closing '/'
    } else {
      out += ch;
    }
  }
  return out;
}

/** Removes trailing commas outside strings so JSONC parses as JSON. */
export function stripTrailingCommas(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j]!)) j++;
      if (text[j] === "]" || text[j] === "}") continue;
    }
    out += ch;
  }
  return out;
}

/**
 * Reads the project's bun.lock (JSONC: comments and trailing commas) and
 * returns the packages it pins.
 */
export async function loadPackages(repoRoot: string): Promise<ResolvedInput[]> {
  const path = `${repoRoot}/bun.lock`;
  let text: string;
  try {
    text = await Bun.file(path).text();
  } catch {
    throw new Error(`Lockfile not found at ${path}`);
  }
  let lock: { packages?: Record<string, unknown> };
  try {
    lock = JSON.parse(stripTrailingCommas(stripJsoncComments(text)));
  } catch {
    throw new Error(`Lockfile at ${path} is not valid JSON`);
  }
  const packages: ResolvedInput[] = [];
  for (const [name, spec] of Object.entries(lock.packages ?? {})) {
    const first = Array.isArray(spec)
      ? String(spec[0] ?? "")
      : String(spec ?? "");
    const at = first.lastIndexOf("@");
    if (at < 0) continue;
    const version = first.slice(at + 1).trim();
    if (!version || version.includes(":")) continue;
    const unscoped = name.slice(name.lastIndexOf("/") + 1);
    packages.push({
      name,
      version,
      tarball: `https://registry.npmjs.org/${name}/-/${unscoped}-${version}.tgz`,
    });
  }
  return packages;
}

/**
 * Runs the dependency scanner and converts advisories into CodeScanFindings.
 */
export async function scanDeps(
  input: { packages: ResolvedInput[] },
  config: ScannerConfig,
  deps: ScanDependencies = {},
): Promise<DepsScanOutput> {
  const diagnostics: string[] = [];
  const advisories = await scanPackages(input.packages, config, {
    ...deps,
    diagnostic: (message: string) => {
      diagnostics.push(message);
      deps.diagnostic?.(message);
    },
  });
  const coverageFailure = advisories.some((advisory) =>
    (advisory.description ?? "").includes("required provider coverage"),
  );
  const findings: CodeScanFinding[] = advisories.map((advisory) => {
    const description = advisory.description ?? "";
    const id = description.split(":")[0]?.trim() || "advisory";
    const fatal = advisory.level === "fatal";
    return {
      tool: "deps",
      ruleId: id,
      severity: fatal ? "critical" : "medium",
      file: advisory.package,
      description,
      ...(advisory.url ? { url: advisory.url } : {}),
    };
  });
  const sarif = findingsToSarifResult(findings, {
    name: "deps",
    version: "1.0.0",
  });
  const failOnFindings = advisories.some(
    (advisory) => advisory.level === "fatal",
  );
  const complete =
    !coverageFailure &&
    !diagnostics.some((message) =>
      message.includes("required provider coverage"),
    );
  return { findings, sarif, complete, failOnFindings };
}
