import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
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
import {
  scanPackages,
  type ResolvedInput,
  type ScanDependencies,
} from "./coordinator.ts";
import { findingsToSarifResult } from "./sarif.ts";
import {
  filterCodeFindings,
  isPathExcluded,
  type SuppressedCodeFinding,
} from "./ignores.ts";

export type CodeScanKind = "secrets" | "code";

export interface CodeScanOutput {
  diagnostics?: string[];
  findings: CodeScanFinding[];
  sarif: unknown;
  complete: boolean;
  failOnFindings: boolean;
  suppressedFindings: Array<CodeScanFinding & { reason: string }>;
  excludedFiles: string[];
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

async function runGit(args: string[]): Promise<string> {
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

export function gitText(root: string, args: string[]): Promise<string> {
  return runGit(["-C", root, ...args]);
}

const defaultGit = (args: string[]): Promise<string> => runGit(args);

/**
 * Changed files between `<base>` and HEAD (merge-base semantics), excluding
 * deleted files. Sorted, deduplicated.
 */
export async function resolveChangedFiles(
  repoRoot: string,
  base: string,
  git: (args: string[]) => Promise<string> = defaultGit,
  head = "HEAD",
): Promise<string[]> {
  const stdout = await git([
    "-C",
    repoRoot,
    "diff",
    "--name-only",
    "--diff-filter=d",
    `${base}...${head}`,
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
  const byKey = new Map<string, CodeScanFinding>();
  const result: CodeScanFinding[] = [];
  for (const finding of findings) {
    const key = [
      finding.tool,
      finding.ruleId,
      finding.file,
      finding.line ?? "",
      finding.column ?? "",
    ].join("|");
    const existing = byKey.get(key);
    if (existing) {
      // First non-empty metadata wins: a duplicate at the same location may
      // carry a url/description/severity the first copy lacked.
      if (!existing.url && finding.url) existing.url = finding.url;
      if (!existing.description && finding.description)
        existing.description = finding.description;
      if (!existing.severity && finding.severity)
        existing.severity = finding.severity;
      continue;
    }
    const copy = { ...finding };
    byKey.set(key, copy);
    result.push(copy);
  }
  return result;
}

function requireEnabledAdapters(
  config: ScannerConfig,
  kind: CodeScanKind,
): string[] {
  const enabled = enabledCodeAdapters(config, kind);
  if (enabled.length === 0)
    throw new Error(`No enabled ${kind} adapters in configuration`);
  return enabled;
}

/**
 * One zero-result run per enabled adapter, with the same tool identity
 * (name, version "1.0.0") a real scan emits — so uploading this SARIF
 * clears that adapter/category's stale alerts instead of adding a
 * spurious second tool.
 */
export function zeroResultRuns(
  config: ScannerConfig,
  kind: CodeScanKind,
): Array<{
  tool: { name: string; version: string };
  findings: CodeScanFinding[];
}> {
  return requireEnabledAdapters(config, kind).map((name) => ({
    tool: { name, version: "1.0.0" },
    findings: [],
  }));
}

async function scanHistory(
  input: CodeScanInput,
  range: NonNullable<CodeScanInput["commitRange"]>,
  config: ScannerConfig,
  deps: ScanDeps,
): Promise<CodeScanOutput> {
  const root = input.repoRoot;
  const runs = zeroResultRuns(config, "code");
  const output: CodeScanOutput = {
    findings: [],
    excludedFiles: [],
    suppressedFindings: [],
    complete: true,
    failOnFindings: false,
    sarif: undefined,
  };
  if (
    (await gitText(root, ["rev-parse", "--is-shallow-repository"])).trim() !==
    "false"
  )
    throw new Error("Code history requires full Git history");
  const commits = await gitText(root, [
    "rev-list",
    "--reverse",
    "--end-of-options",
    `${range.base}..${range.head}`,
    "--",
  ]);
  for (const commit of commits.split("\n").filter(Boolean)) {
    input.signal.throwIfAborted();
    // Compare merges with every parent. Read raw blobs without checkout filters or hooks.
    const records = (
      await gitText(root, [
        "diff-tree",
        "--root",
        "-m",
        "--no-commit-id",
        "--no-renames",
        "--no-abbrev",
        "--raw",
        "-r",
        "-z",
        commit,
        "--",
      ])
    ).split("\0");
    const blobs = new Map<string, string>();
    for (let i = 0; i < records.length - 1; i += 2) {
      const [, mode, , oid] = records[i]!.split(" ");
      if (mode === "000000" || mode === "120000" || mode === "160000") continue;
      const file = records[i + 1]!;
      if (
        !oid ||
        !file ||
        /^[-@]/.test(file) ||
        /[\\:\uFFFD]/.test(file) ||
        file
          .split("/")
          .some(
            (part) =>
              !part ||
              part === "." ||
              part === ".." ||
              part.toLowerCase() === ".git",
          )
      )
        throw new Error("Unsupported code history path");
      blobs.set(file, oid);
    }
    if (!blobs.size) continue;
    const dir = mkdtempSync(join(tmpdir(), "revet-history-"));
    try {
      for (const [file, oid] of blobs) {
        input.signal.throwIfAborted();
        const proc = Bun.spawn(["git", "-C", root, "cat-file", "blob", oid], {
          stdout: "pipe",
          stderr: "ignore",
        });
        const [bytes, status] = await Promise.all([
          new Response(proc.stdout).bytes(),
          proc.exited,
        ]);
        if (status !== 0) throw new Error("Cannot read historical blob");
        const path = join(dir, file);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
      }
      const result = await scanCode(
        "code",
        {
          repoRoot: dir,
          files: [...blobs.keys()],
          signal: input.signal,
          ...(input.spawn ? { spawn: input.spawn } : {}),
        },
        config,
        deps,
      );
      output.complete &&= result.complete;
      if (result.diagnostics)
        output.diagnostics = [
          ...new Set([...(output.diagnostics ?? []), ...result.diagnostics]),
        ];
      output.failOnFindings ||= result.failOnFindings;
      for (const finding of [...result.findings, ...result.suppressedFindings])
        finding.description = `[${commit}] ${finding.description}`;
      output.findings.push(...result.findings);
      output.suppressedFindings.push(...result.suppressedFindings);
      output.excludedFiles.push(...result.excludedFiles);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  for (const finding of output.findings) {
    let run = runs.find((item) => item.tool.name === finding.tool);
    if (!run) {
      run = { tool: { name: finding.tool, version: "1.0.0" }, findings: [] };
      runs.push(run);
    }
    run.findings.push(finding);
  }
  output.sarif = buildMultiRunSarif(runs);
  return output;
}

export async function scanCode(
  kind: CodeScanKind,
  input: CodeScanInput,
  config: ScannerConfig,
  deps: ScanDeps = {},
): Promise<CodeScanOutput> {
  if (kind === "code" && input.commitRange)
    return scanHistory(input, input.commitRange, config, deps);
  const kindConfig = codeScanningConfig(config, kind);
  const policy = kindConfig.policy;
  const diagnostic = deps.diagnostic ?? (() => {});
  const loadAdapter = deps.loadAdapter ?? loadCodeAdapter;
  const enabled = requireEnabledAdapters(config, kind);
  const excludePaths = kindConfig.exclude_paths ?? [];
  const findingIgnores = kindConfig.ignores ?? [];
  const matchKeys = findingIgnores.flatMap((ignore) => ignore.match_key ?? []);
  const diagnostics: string[] = [];
  const scanFiles = input.files?.filter(
    (file) => !isPathExcluded(file, excludePaths, findingIgnores),
  );
  const excludedFiles = input.files
    ? input.files.filter((file) =>
        isPathExcluded(file, excludePaths, findingIgnores),
      )
    : [];
  if (input.files !== undefined && scanFiles!.length === 0) {
    // Everything the caller selected is excluded: a clean no-op. Adapters
    // must not receive an empty list (they would scan the whole repo).
    return {
      findings: [],
      sarif: buildMultiRunSarif(zeroResultRuns(config, kind)),
      complete: true,
      failOnFindings: false,
      suppressedFindings: [],
      excludedFiles,
    };
  }
  const suppressedFindings: SuppressedCodeFinding[] = [];
  interface Runner {
    name: string;
    adapter?: CodeScanAdapter;
    loadError?: string;
    timeoutMs: number;
    options: Record<string, unknown>;
  }
  // A load failure is a failed runner for policy purposes, not a rejection of the whole scan:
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
      diagnostics.push(`${name}: failed to load adapter`);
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
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Hard timeout: race the scan against expiry so an adapter that ignores
    // the abort signal cannot hang the whole scan.
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error(`scan timed out after ${runner.timeoutMs}ms`));
        abort.abort();
      }, runner.timeoutMs);
    });
    try {
      const scanPromise = runner.adapter.scan(
        {
          repoRoot: input.repoRoot,
          ...(scanFiles ? { files: scanFiles } : {}),
          ...(input.commitRange ? { commitRange: input.commitRange } : {}),
          signal: abort.signal,
          ...(input.spawn ? { spawn: input.spawn } : {}),
        },
        {
          options: runner.options,
          ...(name === "betterleaks" && matchKeys.length ? { matchKeys } : {}),
          ...(input.spawn ? { spawn: input.spawn } : {}),
        },
        abort.signal,
      );
      const result = await Promise.race([scanPromise, timeoutPromise]);
      const filtered = filterCodeFindings(
        result.findings,
        excludePaths,
        findingIgnores,
      );
      suppressedFindings.push(...filtered.suppressed);
      perAdapterFindings.set(name, filtered.findings);
      if (!result.complete) diagnostics.push(`${name}: incomplete report`);
      return result.complete;
    } catch (error) {
      // Raw adapter errors may contain secrets. Keep them out of CLI output.
      diagnostics.push(
        timedOut
          ? `${name}: scan timed out after ${runner.timeoutMs}ms`
          : `${name}: scan failed`,
      );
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
    ...(!satisfied && diagnostics.length ? { diagnostics } : {}),
    failOnFindings,
    suppressedFindings,
    excludedFiles,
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
  json: string;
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
  const heading = result.complete
    ? `${summary} (${toolNames || "no findings"})`
    : [`Incomplete scan: ${summary}`, ...(result.diagnostics ?? [])].join("\n");
  const text = format === "both" ? `${heading}\n${lines.join("\n")}` : heading;
  const json = JSON.stringify(
    {
      kind: context.kind,
      complete: result.complete,
      ...(result.diagnostics ? { diagnostics: result.diagnostics } : {}),
      failOnFindings: result.failOnFindings ?? false,
      findings: result.findings,
      suppressedFindings: result.suppressedFindings ?? [],
      suppressedCount: result.suppressedFindings?.length ?? 0,
      excludedFiles: result.excludedFiles ?? [],
      tools: [...new Set(result.findings.map((f) => f.tool))],
    },
    null,
    2,
  );

  const forcePath = context.output;
  const toStdout =
    (context.isAgent || context.isCI || !context.interactive) && !forcePath;
  const sarifOutput = forcePath
    ? forcePath
    : toStdout
      ? "stdout"
      : `.revet/sarif/${context.kind}-${Date.now()}.sarif`;

  return { text, sarifOutput, json };
}

// ---------------------------------------------------------------------------
// deps kind
// ---------------------------------------------------------------------------

export type DepsScanOutput = CodeScanOutput;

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
    lock = Bun.JSONC.parse(text) as { packages?: Record<string, unknown> };
  } catch (error) {
    const detail = error instanceof Error ? ` (${error.message})` : "";
    throw new Error(`Lockfile at ${path} is not valid JSON${detail}`);
  }
  const packages: ResolvedInput[] = [];
  const seen = new Set<string>();
  // Lockfile keys are installation paths, not package identities: a nested
  // entry appends the real name to its parent's path (`@babel/core/semver`)
  // and an npm alias uses the alias as the key. The resolved spec in
  // value[0] (`name@version`) carries the real identity, so split there —
  // at the last `@`, which keeps scoped names (`@scope/name@1.2.3`) intact.
  for (const spec of Object.values(lock.packages ?? {})) {
    const first = Array.isArray(spec)
      ? String(spec[0] ?? "")
      : String(spec ?? "");
    const at = first.lastIndexOf("@");
    if (at <= 0) continue;
    const name = first.slice(0, at).trim();
    const version = first.slice(at + 1).trim();
    if (!name || !version || version.includes(":")) continue;
    // Nested installs of the same real package@version collapse here; the
    // coordinator also dedupes candidates by name+version.
    const key = JSON.stringify([name, version]);
    if (seen.has(key)) continue;
    seen.add(key);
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
  const suppressed: SuppressedCodeFinding[] = [];
  const advisories = await scanPackages(input.packages, config, {
    ...deps,
    diagnostic: (message: string) => {
      diagnostics.push(message);
      deps.diagnostic?.(message);
    },
    onSuppressedFindings: (items) => {
      for (const item of items)
        suppressed.push({
          tool: "deps",
          ruleId: item.finding.id,
          ...(item.finding.severity ? { severity: item.finding.severity } : {}),
          file: item.finding.package.name,
          description: item.finding.description,
          ...(item.finding.url ? { url: item.finding.url } : {}),
          reason: item.reason,
        });
      deps.onSuppressedFindings?.(items);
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
  return {
    findings,
    sarif,
    complete,
    failOnFindings,
    suppressedFindings: suppressed,
    excludedFiles: [],
  };
}
