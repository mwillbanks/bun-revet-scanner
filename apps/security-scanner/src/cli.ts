#!/usr/bin/env bun
import {
  closeSync,
  fchmodSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { type Readable, Writable } from "node:stream";
import { isDeepStrictEqual, parseArgs } from "node:util";
import manifest from "../package.json" with { type: "json" };
import {
  BUILTIN_PROVIDERS,
  CODE_SCAN_ADAPTERS,
  DEFAULT_CONFIG,
  SECRET_SCAN_ADAPTERS,
  SECRET_SERVICE,
  codeScanningConfig,
  enabledCodeAdapters,
  enabledProviders,
  findProjectRoot,
  loadConfig,
  type ScannerConfig,
} from "./config.ts";
import {
  formatOutput,
  gitText,
  loadPackages,
  resolveChangedFiles,
  scanCode,
  scanDeps,
  zeroResultRuns,
  type CodeScanKind,
} from "./code-scan.ts";
import { downloadBinary } from "./binaries.ts";
import { buildMultiRunSarif } from "./sarif.ts";
import { emitGithubAnnotations } from "./github-annotations.ts";
import {
  installHook,
  uninstallHook,
  type HookKind,
  type HookMode,
} from "./hook.ts";
import {
  configureIntent,
  hasIntentDependency,
  installIntent,
  isIntentInstalled,
  runIntent,
} from "./intent.ts";

type ColorMode = "auto" | "always" | "never";

function table(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(
      "bunfig.toml has an incompatible install or security value.",
    );
  }
  return value as Record<string, unknown>;
}

export function configureBunfig(text: string): string {
  const original = table(Bun.TOML.parse(text));
  const install = table(original.install);
  const security = table(install.security);
  if (security.scanner === manifest.name) return text;
  if (security.scanner !== undefined)
    throw new Error("bunfig.toml already selects another scanner.");

  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const setting = `scanner = "${manifest.name}"`;
  const section = /^[\t ]*\[install\.security\][\t ]*(?:#[^\r\n]*)?(?=\r?$)/gm;
  const sections = [...text.matchAll(section)];
  if (sections.length > 1)
    throw new Error("Cannot locate a unique scanner table in bunfig.toml.");
  const header = sections[0];
  const boundary =
    header === undefined ? text.length : header.index + header[0].length;
  const updated =
    header === undefined
      ? text +
        (text.length === 0 || text.endsWith(newline) ? "" : newline) +
        (text.length === 0 ? "" : newline) +
        "[install.security]" +
        newline +
        setting +
        newline
      : text.slice(0, boundary) +
        newline +
        setting +
        text.slice(boundary) +
        (text.endsWith(newline) ? "" : newline);

  const expected = {
    ...original,
    install: { ...install, security: { ...security, scanner: manifest.name } },
  };
  if (!isDeepStrictEqual(Bun.TOML.parse(updated), expected)) {
    throw new Error(
      "Cannot update bunfig.toml without changing unrelated settings.",
    );
  }
  return updated;
}

function readOptional(path: string): string | undefined {
  try {
    if (!lstatSync(path).isFile())
      throw new Error("Expected a regular file: " + path);
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

type Edit = {
  name: string;
  path: string;
  previous: string | undefined;
  content: string;
};

type Selection = {
  adapters: readonly string[];
  mode: ScannerConfig["policy"]["mode"];
  quorum: number;
  socketSecretKey?: string;
  telemetry?: { enabled: boolean; endpoint?: string };
  intent?: boolean;
  secretAdapters?: readonly string[];
  codeAdapters?: readonly string[];
};

function setScannerValues(
  text: string,
  section: string,
  values: Record<string, boolean | number | string>,
): string {
  const original = Bun.TOML.parse(text) as Record<string, unknown>;
  const parts = section.split(".");
  let currentValue: unknown = original;
  for (const part of parts)
    currentValue = (currentValue as Record<string, unknown> | undefined)?.[
      part
    ];
  const current = currentValue as Record<string, unknown> | undefined;
  const next = { ...current, ...values };
  if (isDeepStrictEqual(next, current)) return text;

  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const [match, duplicate] = [
    ...text.matchAll(/^[\t ]*\[([^\]\r\n]+)\][\t ]*(?:#[^\r\n]*)?(?=\r?$)/gm),
  ].filter((candidate) => candidate[1] === section);
  if (duplicate) throw new Error(`Cannot locate a unique [${section}] table.`);
  let updated: string;
  if (!match) {
    let nested: Record<string, unknown> = values;
    for (const part of [...parts].reverse()) nested = { [part]: nested };
    updated =
      text +
      (text && !text.endsWith(newline) ? newline : "") +
      (text ? newline : "") +
      Bun.TOML.stringify(nested).replaceAll("\n", newline);
  } else {
    const start = match.index + match[0].length;
    const following = text.slice(start);
    const nextHeader =
      /^[\t ]*\[\[?[^\]\r\n]+\]\]?[\t ]*(?:#[^\r\n]*)?(?=\r?$)/m.exec(
        following,
      );
    const end = nextHeader?.index ?? following.length;
    let body = following.slice(0, end);
    for (const [key, value] of Object.entries(values)) {
      if (current?.[key] === value) continue;
      const assignment = new RegExp(
        `^([\\t ]*${key}[\\t ]*=[\\t ]*)[^#\\r\\n]*?([\\t ]*(?:#[^\\r\\n]*)?)(?=\\r?$)`,
        "gm",
      );
      const [setting, repeated] = [...body.matchAll(assignment)];
      if (repeated)
        throw new Error(`Cannot locate ${section}.${key} uniquely.`);
      const encoded = JSON.stringify(value);
      body = setting
        ? body.replace(
            assignment,
            (_line, prefix, suffix) => prefix + encoded + suffix,
          )
        : newline + key + " = " + encoded + (body || newline);
    }
    updated = text.slice(0, start) + body + following.slice(end);
  }

  const expected = structuredClone(original) as Record<string, unknown>;
  let expectedCursor = expected;
  for (const part of parts.slice(0, -1)) {
    const childTable = expectedCursor[part];
    const replacement =
      childTable && typeof childTable === "object" && !Array.isArray(childTable)
        ? childTable
        : {};
    Object.defineProperty(expectedCursor, part, {
      value: replacement,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    expectedCursor = replacement as Record<string, unknown>;
  }
  Object.defineProperty(expectedCursor, parts.at(-1)!, {
    value: next,
    enumerable: true,
    writable: true,
    configurable: true,
  });
  try {
    if (isDeepStrictEqual(Bun.TOML.parse(updated), expected)) return updated;
  } catch {
    // Inline, dotted, or nonstandard syntax can conflict with the new table.
  }
  throw new Error(
    `Cannot edit [${section}] safely. Use explicit TOML tables for setup.`,
  );
}

export function prepareInit(
  root: string,
  selection: Selection = {
    adapters: enabledProviders(DEFAULT_CONFIG),
    mode: "fallback-tree",
    quorum: DEFAULT_CONFIG.policy.quorum_min,
  },
): Edit[] {
  const configName = "revet-scanner.toml";
  const configPath = join(root, configName);
  const existingConfig = readOptional(configPath);
  const bunfigPath = join(root, "bunfig.toml");
  const existingBunfig = readOptional(bunfigPath);
  const updatedBunfig = configureBunfig(existingBunfig ?? "");
  let updatedConfig = setScannerValues(existingConfig ?? "", "policy", {
    mode: selection.mode,
    ...(selection.mode === "quorum" ? { quorum_min: selection.quorum } : {}),
  });
  for (const name of BUILTIN_PROVIDERS) {
    updatedConfig = setScannerValues(updatedConfig, `adapters.${name}`, {
      enabled: selection.adapters.includes(name),
      ...(name === "socket" && selection.socketSecretKey
        ? { secret_key: selection.socketSecretKey }
        : {}),
    });
  }
  if (selection.secretAdapters !== undefined) {
    for (const name of SECRET_SCAN_ADAPTERS) {
      updatedConfig = setScannerValues(
        updatedConfig,
        `secret_scanning.adapters.${name}`,
        { enabled: selection.secretAdapters.includes(name) },
      );
    }
  }
  if (selection.codeAdapters !== undefined) {
    for (const name of CODE_SCAN_ADAPTERS) {
      updatedConfig = setScannerValues(
        updatedConfig,
        `code_scanning.adapters.${name}`,
        { enabled: selection.codeAdapters.includes(name) },
      );
    }
  }
  if (selection.telemetry) {
    const { enabled, endpoint } = selection.telemetry;
    updatedConfig = setScannerValues(updatedConfig, "telemetry", {
      enabled,
      ...(endpoint === undefined ? {} : { endpoint }),
    });
  }
  const changes: Edit[] = [];
  if (selection.intent) {
    const packagePath = join(root, "package.json");
    const agentsPath = join(root, "AGENTS.md");
    const previousPackage = readOptional(packagePath);
    if (!previousPackage)
      throw new Error("Intent setup requires a package.json.");
    const previousAgents = readOptional(agentsPath);
    const { packageJson, instructions } = configureIntent(
      previousPackage,
      previousAgents ?? "",
    );
    if (packageJson !== previousPackage)
      changes.push({
        name: "package.json",
        path: packagePath,
        previous: previousPackage,
        content: packageJson,
      });
    if (instructions !== previousAgents)
      changes.push({
        name: "AGENTS.md",
        path: agentsPath,
        previous: previousAgents,
        content: instructions,
      });
  }
  if (existingConfig !== updatedConfig) {
    changes.push({
      name: configName,
      path: configPath,
      previous: existingConfig,
      content: updatedConfig,
    });
  }
  if (existingBunfig !== updatedBunfig) {
    changes.push({
      name: "bunfig.toml",
      path: bunfigPath,
      previous: existingBunfig,
      content: updatedBunfig,
    });
  }
  return changes;
}

function verifyUnchanged(changes: Edit[]): void {
  for (const edit of changes) {
    if (readOptional(edit.path) !== edit.previous) {
      throw new Error(edit.name + " changed after preview. Run init again.");
    }
  }
}

export function applyInit(changes: Edit[]): void {
  verifyUnchanged(changes);
  for (const edit of changes) {
    const temporary = edit.path + "." + crypto.randomUUID();
    const handle = openSync(temporary, "wx", 0o600);
    try {
      try {
        writeFileSync(handle, edit.content, "utf8");
        if (edit.previous !== undefined)
          fchmodSync(handle, lstatSync(edit.path).mode & 0o777);
      } finally {
        closeSync(handle);
      }
      if (edit.previous === undefined) {
        linkSync(temporary, edit.path);
      } else {
        if (readOptional(edit.path) !== edit.previous) {
          throw new Error(
            edit.name + " changed after preview. Run init again.",
          );
        }
        renameSync(temporary, edit.path);
      }
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}

export function colorize(
  text: string,
  mode: ColorMode,
  tty: boolean,
  noColor: string | undefined,
): string {
  if (mode === "never" || (mode === "auto" && (!tty || noColor !== undefined)))
    return text;
  return (Bun.color("green", "ansi-16") ?? "") + text + "\x1b[0m";
}

const usage =
  "Usage: bun-revet-scanner init [--dry-run|--yes] [--adapters <list>] [--policy <mode>] [--quorum <count>]\n" +
  "            [--secret-adapters <list>] [--code-adapters <list>] [--telemetry-endpoint <url>|--no-telemetry] [--intent]\n" +
  "       bun-revet-scanner skills list | load <skill-id>\n" +
  "       bun-revet-scanner scan --kind secrets|code|deps [--changed <base> [--changed-head <ref>]|--commits <base> [--commits-head <ref>]|--files <list>|--staged]\n" +
  "            [--format sarif|json|both] [--output <path>] [--download-binaries]\n" +
  "            [--fail-on-findings|--no-fail-on-findings]\n" +
  "       bun-revet-scanner hook install|uninstall --kind secrets|code [--mode pre-commit|pre-push]\n" +
  "       bun-revet-scanner --help | --version";

const scanUsage =
  "Usage: bun-revet-scanner scan --kind secrets|code|deps [--changed <base> [--changed-head <ref>]|--commits <base> [--commits-head <ref>]|--files <list>|--staged]\n" +
  "            [--format sarif|json|both] [--output <path>] [--download-binaries]\n" +
  "            [--fail-on-findings|--no-fail-on-findings] [--annotate] [--no-custom-adapters]";

const hookUsage =
  "Usage: bun-revet-scanner hook install|uninstall --kind secrets|code [--mode pre-commit|pre-push]";

type Terminal = {
  question(prompt: string, hidden?: boolean): Promise<string>;
  close(): void;
};

async function chooseSetup(
  current: ScannerConfig,
  terminal?: Terminal,
): Promise<Selection> {
  const enabled = enabledProviders(current);
  const defaults = BUILTIN_PROVIDERS.filter((name) => enabled.includes(name));
  const adapters = terminal
    ? (
        await terminal.question(
          `Enabled adapters: socket, osv, npm, bun-audit (comma-separated) [${defaults.join(",")}]: `,
        )
      ).trim()
    : "";
  const chosen = adapters
    ? adapters.split(",").map((name) => name.trim())
    : defaults;
  if (
    chosen.some((name) => !BUILTIN_PROVIDERS.some((option) => option === name))
  )
    throw new Error(
      "Choose adapter names from socket, osv, npm, and bun-audit.",
    );

  const mode = terminal
    ? (
        await terminal.question(
          `Policy: fallback-tree, quorum, all-required, any [${current.policy.mode}]: `,
        )
      ).trim() || current.policy.mode
    : current.policy.mode;
  if (
    mode !== "fallback-tree" &&
    mode !== "quorum" &&
    mode !== "all-required" &&
    mode !== "any"
  )
    throw new Error("Choose fallback-tree, quorum, all-required, or any.");

  const count = new Set(chosen).size + enabled.length - defaults.length;
  let quorum = Math.min(current.policy.quorum_min, count);
  if (terminal && mode === "quorum") {
    const answer = (
      await terminal.question(`Required providers (1-${count}) [${quorum}]: `)
    ).trim();
    if (answer) quorum = Number(answer);
  }

  let secretAdapters: readonly string[] | undefined;
  let codeAdapters: readonly string[] | undefined;
  if (terminal) {
    const configureKind = async (
      configurePrompt: string,
      adaptersPrompt: (defaults: string) => string,
      all: readonly string[],
      enabledNow: readonly string[],
      invalidMessage: string,
      yesNoMessage: string,
    ): Promise<readonly string[] | undefined> => {
      const answer = (await terminal.question(configurePrompt)).trim();
      if (answer && !/^(?:y(?:es)?|n(?:o)?)$/i.test(answer))
        throw new Error(yesNoMessage);
      if (!/^y(?:es)?$/i.test(answer)) return undefined;
      const kindDefaults = all.filter((name) => enabledNow.includes(name));
      const raw = (
        await terminal.question(adaptersPrompt(kindDefaults.join(",")))
      ).trim();
      const kindChosen = raw
        ? raw.split(",").map((name) => name.trim())
        : kindDefaults;
      if (kindChosen.some((name) => !all.includes(name)))
        throw new Error(invalidMessage);
      return kindChosen;
    };
    secretAdapters = await configureKind(
      "Configure secret scanning? [y/N] ",
      (kindDefaults) =>
        `Enabled secret-scanning adapters: betterleaks, kingfisher, trufflehog (comma-separated) [${kindDefaults}]: `,
      SECRET_SCAN_ADAPTERS,
      enabledCodeAdapters(current, "secrets"),
      "Choose adapter names from betterleaks, kingfisher, and trufflehog.",
      "Answer yes or no for secret scanning.",
    );
    codeAdapters = await configureKind(
      "Configure code scanning? [y/N] ",
      (kindDefaults) =>
        `Enabled code-scanning adapters: opengrep, semgrep, bearer, codex-security (comma-separated) [${kindDefaults}]: `,
      CODE_SCAN_ADAPTERS,
      enabledCodeAdapters(current, "code"),
      "Choose adapter names from opengrep, semgrep, bearer, and codex-security.",
      "Answer yes or no for code scanning.",
    );
  }
  return {
    adapters: chosen,
    mode,
    quorum,
    ...(secretAdapters !== undefined ? { secretAdapters } : {}),
    ...(codeAdapters !== undefined ? { codeAdapters } : {}),
  };
}

export function createSetupTerminal(
  input: Readable,
  output: Writable,
): Terminal {
  let hidden = false;
  const terminal = createInterface({
    input,
    output: new Writable({
      write(chunk, _encoding, callback) {
        if (!hidden) output.write(chunk);
        callback();
      },
    }),
    terminal: true,
    historySize: 0,
  });
  return {
    async question(prompt, conceal = false) {
      if (!conceal) return terminal.question(prompt);
      hidden = true;
      output.write(prompt);
      try {
        return await terminal.question("");
      } finally {
        hidden = false;
        output.write("\n");
      }
    },
    close: () => terminal.close(),
  };
}

export const INIT_TTY_ERROR =
  "bun-revet-scanner init requires an interactive terminal: both stdin " +
  "and stdout must be TTYs. Run init in a terminal, preview with " +
  "'bun-revet-scanner init --dry-run', or edit revet-scanner.toml directly.";

function openInteractiveTerminal(): Terminal {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(INIT_TTY_ERROR);
  }
  return createSetupTerminal(process.stdin, process.stdout);
}

export async function main(
  args = Bun.argv.slice(2),
  root?: string,
  openTerminal = openInteractiveTerminal,
  saveSecret: (credential: {
    service: string;
    name: string;
    value: string;
  }) => Promise<void> = Bun.secrets.set,
  installSkillsTool: (directory: string) => Promise<void> = installIntent,
  downloadTool: (tool: string) => Promise<unknown> = downloadBinary,
): Promise<number> {
  if (args[0] === "scan")
    return runScan(
      args.slice(1),
      root ?? (await findProjectRoot()),
      downloadTool,
    );
  if (args[0] === "hook")
    return runHook(args.slice(1), root ?? (await findProjectRoot()));
  if (args[0] === "skills")
    return runIntent(
      args.slice(1),
      root ?? (await findProjectRoot()),
      root ?? process.cwd(),
    );
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean" },
      yes: { type: "boolean" },
      adapters: { type: "string" },
      policy: { type: "string" },
      quorum: { type: "string" },
      "secret-adapters": { type: "string" },
      "code-adapters": { type: "string" },
      "telemetry-endpoint": { type: "string" },
      "no-telemetry": { type: "boolean" },
      intent: { type: "boolean" },
      color: { type: "string", default: "auto" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help || args.length === 0) {
    console.log(usage);
    return 0;
  }
  if (values.version) {
    console.log(manifest.version);
    return 0;
  }
  const mode = values.color;
  if (
    positionals.length !== 1 ||
    positionals[0] !== "init" ||
    (mode !== "auto" && mode !== "always" && mode !== "never")
  ) {
    throw new Error(usage);
  }
  const output = (text: string) =>
    console.log(
      colorize(text, mode, process.stdout.isTTY === true, Bun.env.NO_COLOR),
    );
  const explicit = [
    "adapters",
    "policy",
    "quorum",
    "secret-adapters",
    "code-adapters",
    "telemetry-endpoint",
    "no-telemetry",
    "intent",
  ].some((key) => values[key as keyof typeof values] !== undefined);
  if (values.yes && values["dry-run"])
    throw new Error("Choose --yes or --dry-run, not both.");
  if (explicit && !values.yes && !values["dry-run"])
    throw new Error("Explicit init choices require --yes or --dry-run.");
  if (values["no-telemetry"] && values["telemetry-endpoint"])
    throw new Error("Choose --telemetry-endpoint or --no-telemetry.");
  const directory = root ?? (await findProjectRoot());
  // Fail before any prompt or file work when there is no terminal.
  const terminal = values["dry-run"] || values.yes ? undefined : openTerminal();
  try {
    const current = await loadConfig(directory, {});
    const selection = await chooseSetup(current, terminal);
    const names = (
      value: string,
      allowed: readonly string[],
      message: string,
    ) => {
      const selected = value ? value.split(",").map((name) => name.trim()) : [];
      if (selected.some((name) => !allowed.includes(name)))
        throw new Error(message);
      return [...new Set(selected)];
    };
    if (values.adapters !== undefined) {
      selection.adapters = names(
        values.adapters,
        BUILTIN_PROVIDERS,
        "Choose adapter names from socket, osv, npm, and bun-audit.",
      );
      if (!selection.adapters.length)
        throw new Error("Choose at least one dependency adapter.");
    }
    if (values.policy !== undefined) {
      if (
        !["fallback-tree", "quorum", "all-required", "any"].includes(
          values.policy,
        )
      )
        throw new Error("Choose fallback-tree, quorum, all-required, or any.");
      selection.mode = values.policy as Selection["mode"];
    }
    if (values.quorum !== undefined) {
      if (!/^[1-9][0-9]*$/.test(values.quorum))
        throw new Error("Quorum must be a positive integer.");
      selection.quorum = Number(values.quorum);
    }
    if (values["secret-adapters"] !== undefined)
      selection.secretAdapters = names(
        values["secret-adapters"],
        SECRET_SCAN_ADAPTERS,
        "Choose adapter names from betterleaks, kingfisher, and trufflehog.",
      );
    if (values["code-adapters"] !== undefined)
      selection.codeAdapters = names(
        values["code-adapters"],
        CODE_SCAN_ADAPTERS,
        "Choose adapter names from opengrep, semgrep, bearer, and codex-security.",
      );
    if (values["telemetry-endpoint"] !== undefined)
      selection.telemetry = {
        enabled: true,
        endpoint: values["telemetry-endpoint"],
      };
    if (values["no-telemetry"]) selection.telemetry = { enabled: false };
    if (values.intent) selection.intent = true;
    const token =
      terminal && selection.adapters.includes("socket")
        ? (
            await terminal.question(
              "Socket API token (optional, input hidden; Enter to skip): ",
              true,
            )
          ).trim()
        : "";
    if (token)
      selection.socketSecretKey =
        current.adapters.socket.secret_key ?? "socket_token";
    if (terminal) {
      const telemetry = current.telemetry;
      const answer = (
        await terminal.question(
          `Enable OTLP telemetry? ${telemetry.enabled ? "[Y/n]" : "[y/N]"} `,
        )
      ).trim();
      if (answer && !/^(?:y(?:es)?|n(?:o)?)$/i.test(answer))
        throw new Error("Answer yes or no for telemetry.");
      const enabled = answer ? /^y/i.test(answer) : telemetry.enabled;
      if (enabled) {
        const endpoint = (
          await terminal.question(
            telemetry.endpoint
              ? "HTTPS OTLP endpoint (Enter to keep configured endpoint): "
              : "HTTPS OTLP endpoint: ",
          )
        ).trim();
        const configuredEndpoint = endpoint || telemetry.endpoint;
        if (!configuredEndpoint)
          throw new Error("Telemetry requires an HTTPS endpoint.");
        if (endpoint || !telemetry.enabled)
          selection.telemetry = { enabled, endpoint: configuredEndpoint };
      } else if (telemetry.enabled) {
        selection.telemetry = { enabled };
      }
      selection.intent = /^y(?:es)?$/i.test(
        (
          await terminal.question(
            "Set up Revet Agent Skills with TanStack Intent? [y/N] ",
          )
        ).trim(),
      );
    }
    let changes = prepareInit(directory, selection);
    const packageEdit = changes.find((edit) => edit.name === "package.json");
    const addsIntent =
      packageEdit?.previous !== undefined &&
      !hasIntentDependency(packageEdit.previous);
    const needsIntentInstall =
      selection.intent && (addsIntent || !(await isIntentInstalled(directory)));
    const candidate = changes.find(
      (edit) => edit.name === "revet-scanner.toml",
    );
    const proposed = await loadConfig(directory, {}, candidate?.content);
    if (changes.length === 0 && !token && !needsIntentInstall) {
      output("Bun Revet Scanner is already configured.");
      return 0;
    }
    output("Enabled adapters: " + enabledProviders(proposed).join(", "));
    if (selection.secretAdapters !== undefined)
      output(
        "Secret-scanning adapters: " +
          enabledCodeAdapters(proposed, "secrets")
            .filter((name) =>
              (SECRET_SCAN_ADAPTERS as readonly string[]).includes(name),
            )
            .join(", "),
      );
    if (selection.codeAdapters !== undefined)
      output(
        "Code-scanning adapters: " +
          enabledCodeAdapters(proposed, "code")
            .filter((name) =>
              (CODE_SCAN_ADAPTERS as readonly string[]).includes(name),
            )
            .join(", "),
      );
    output(
      "Policy: " +
        proposed.policy.mode +
        (proposed.policy.mode === "quorum"
          ? ` (${proposed.policy.quorum_min} required)`
          : ""),
    );
    if (token) output("Store Socket API token in the system credential store.");
    if (selection.telemetry)
      output(
        "Telemetry: " + (proposed.telemetry.enabled ? "enabled" : "disabled"),
      );
    if (selection.intent)
      output("Permit Revet skills subject to existing Intent exclusions.");
    if (needsIntentInstall)
      output("Install TanStack Intent with Bun, without lifecycle scripts.");
    for (const edit of changes) {
      output((edit.previous === undefined ? "Create " : "Update ") + edit.name);
      if (edit.name === "bunfig.toml")
        output(`  [install.security] scanner = "${manifest.name}"`);
    }
    if (
      (!terminal && !values.yes) ||
      (terminal &&
        !/^y(?:es)?$/i.test(
          (await terminal.question("Apply these changes? [y/N] ")).trim(),
        ))
    )
      return 0;
    if (needsIntentInstall) {
      verifyUnchanged(changes);
      if (packageEdit) applyInit([packageEdit]);
      try {
        await installSkillsTool(directory);
      } catch (error) {
        if (packageEdit?.previous !== undefined)
          applyInit([
            {
              ...packageEdit,
              previous: packageEdit.content,
              content: packageEdit.previous,
            },
          ]);
        throw error;
      }
      changes = changes.filter((edit) => edit !== packageEdit);
    }
    if (selection.socketSecretKey) {
      verifyUnchanged(changes);
      try {
        await saveSecret({
          service: SECRET_SERVICE,
          name: selection.socketSecretKey,
          value: token,
        });
      } catch {
        throw new Error(
          "Could not save the Socket API token in the system credential store.",
        );
      }
    }
    applyInit(changes);
    output("Bun Revet Scanner is configured.");
    return 0;
  } finally {
    terminal?.close();
  }
}

async function gitBytes(root: string, args: string[]): Promise<Uint8Array> {
  const proc = Bun.spawn(["git", "-C", root, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [bytes, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (exitCode !== 0) throw new Error(`git failed: ${stderr.trim()}`);
  return new Uint8Array(bytes);
}

export interface StagedSnapshot {
  dir: string;
  files: string[];
  cleanup: () => void;
}

/**
 * Materializes the Git index (staged content, not the working tree) into a
 * temporary snapshot preserving repo-relative paths, so adapters scan exactly
 * what would be committed. Caller must invoke cleanup().
 */
export async function materializeStagedSnapshot(
  root: string,
): Promise<StagedSnapshot> {
  const topLevel = (
    await gitText(root, ["rev-parse", "--show-toplevel"])
  ).trim();
  const files = (
    await gitText(topLevel, [
      "diff",
      "--cached",
      "--name-only",
      "-z",
      "--diff-filter=d",
    ])
  )
    .split("\0")
    .filter((entry) => entry.length > 0);
  if (files.length === 0) return { dir: root, files, cleanup: () => {} };
  const dir = mkdtempSync(join(tmpdir(), "revet-staged-"));
  try {
    for (const file of files) {
      if (
        isAbsolute(file) ||
        file.split("/").includes("..") ||
        file.split("\\").includes("..")
      )
        throw new Error(`Unsafe staged path: ${file}`);
      const destination = join(dir, file);
      mkdirSync(dirname(destination), { recursive: true });
      const content = await gitBytes(topLevel, ["show", `:${file}`]);
      writeFileSync(destination, content);
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  return {
    dir,
    files,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function writeTextUnderRoot(root: string, path: string, text: string): void {
  const resolved = isAbsolute(path) ? path : resolve(root, path);
  mkdirSync(dirname(resolved), { recursive: true });
  writeFileSync(resolved, text);
}

async function runScan(
  args: string[],
  root: string,
  downloadTool: (tool: string) => Promise<unknown> = downloadBinary,
): Promise<number> {
  let values: Record<string, unknown>;
  try {
    ({ values } = parseArgs({
      args,
      allowPositionals: false,
      options: {
        kind: { type: "string" },
        changed: { type: "string" },
        "changed-head": { type: "string" },
        commits: { type: "string" },
        "commits-head": { type: "string" },
        files: { type: "string" },
        staged: { type: "boolean" },
        format: { type: "string", default: "both" },
        output: { type: "string" },
        "download-binaries": { type: "boolean" },
        "fail-on-findings": { type: "boolean" },
        "no-fail-on-findings": { type: "boolean" },
        "no-custom-adapters": { type: "boolean" },
        annotate: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch {
    console.error(scanUsage);
    return 2;
  }
  if (values.help) {
    console.log(scanUsage);
    return 0;
  }
  const kindArg = values.kind as string | undefined;
  if (!kindArg || !["secrets", "code", "deps"].includes(kindArg)) {
    console.error(scanUsage);
    return 2;
  }
  const kind = kindArg as CodeScanKind | "deps";
  if (
    !["sarif", "json", "both"].includes(
      (values.format as string | undefined) ?? "both",
    )
  ) {
    console.error(scanUsage);
    return 2;
  }
  const changed = values.changed as string | undefined;
  const changedHead = values["changed-head"] as string | undefined;
  const commits = values.commits as string | undefined;
  const commitsHead = values["commits-head"] as string | undefined;
  if (commitsHead !== undefined && commits === undefined) {
    console.error("--commits-head requires --commits");
    return 2;
  }
  if (changedHead !== undefined && changed === undefined) {
    console.error("--changed-head requires --changed");
    return 2;
  }
  const filesArg = values.files as string | undefined;
  const staged = values.staged === true;
  if (
    [
      changed !== undefined,
      commits !== undefined,
      filesArg !== undefined,
      staged,
    ].filter(Boolean).length > 1
  ) {
    console.error(
      "--changed, --commits, --files, and --staged are mutually exclusive",
    );
    return 2;
  }
  if (commits !== undefined && kind === "deps") {
    console.error("--commits does not apply to the deps kind");
    return 2;
  }
  if (staged && kind === "deps") {
    console.error("--staged does not apply to the deps kind");
    return 2;
  }
  const format = ((values.format as string | undefined) ?? "both") as
    "sarif" | "json" | "both";
  const config = await loadConfig(root);
  const customAdapters =
    kind === "deps"
      ? config.adapters.custom
      : codeScanningConfig(config, kind).adapters.custom;
  if (
    commits !== undefined &&
    kind === "secrets" &&
    enabledCodeAdapters(config, "secrets").some(
      (name) => name !== "betterleaks",
    )
  ) {
    console.error(
      "--commits requires Betterleaks as the only enabled secret adapter",
    );
    return 2;
  }
  if (
    values["no-custom-adapters"] &&
    customAdapters.some((adapter) => adapter.enabled)
  ) {
    console.error("Custom adapters are disabled for this scan");
    return 1;
  }

  if (values["download-binaries"]) {
    const builtins =
      kind === "secrets" ? SECRET_SCAN_ADAPTERS : CODE_SCAN_ADAPTERS;
    const tools =
      kind === "deps"
        ? []
        : enabledCodeAdapters(config, kind).filter((name) =>
            (builtins as readonly string[]).includes(name),
          );
    for (const tool of tools) {
      try {
        await downloadTool(tool);
      } catch (error) {
        console.error(
          `Failed to download ${tool}: ${error instanceof Error ? error.message : String(error)}`,
        );
        return 1;
      }
    }
  }

  let files: string[] | undefined;
  let commitRange: { base: string; head: string } | undefined;
  let scanRoot = root;
  let stagedCleanup: (() => void) | undefined;
  if (commits !== undefined) {
    try {
      const resolveCommit = async (ref: string): Promise<string> => {
        const oid = (
          await gitText(root, [
            "rev-parse",
            "--verify",
            "--end-of-options",
            `${ref}^{commit}`,
          ])
        ).trim();
        if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(oid))
          throw new Error("Invalid commit reference");
        return oid;
      };
      commitRange = {
        base: await resolveCommit(commits),
        head: await resolveCommit(commitsHead ?? "HEAD"),
      };
    } catch (error) {
      console.error(
        `Failed to resolve commit range: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 1;
    }
  } else if (filesArg !== undefined) {
    files = filesArg
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } else if (changed !== undefined) {
    try {
      files = await resolveChangedFiles(
        root,
        changed,
        undefined,
        changedHead ?? "HEAD",
      );
    } catch (error) {
      console.error(
        `Failed to resolve changed files: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 1;
    }
  } else if (staged) {
    try {
      const snapshot = await materializeStagedSnapshot(root);
      files = snapshot.files;
      scanRoot = snapshot.dir;
      stagedCleanup = snapshot.cleanup;
    } catch (error) {
      console.error(
        `Failed to materialize staged files: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 1;
    }
  }

  const isAgent = Bun.env.AI_AGENT === "1";
  const isCI = Bun.env.CI === "true" || Bun.env.CI === "1";
  const interactive = !isCI && !isAgent && process.stdout.isTTY === true;

  let result;
  try {
    if (kind === "deps") {
      if (files !== undefined) {
        console.error(
          "--files/--changed/--staged do not apply to the deps kind",
        );
        return 2;
      }
      const packages = await loadPackages(root);
      result = await scanDeps({ packages }, config);
    } else if (files !== undefined && files.length === 0) {
      // Empty --changed/--files/--staged result is a clean no-op: adapters
      // must never receive an empty target list (they would fall back to a
      // whole-repo scan or scan nothing while claiming coverage).
      result = {
        findings: [],
        sarif: buildMultiRunSarif(zeroResultRuns(config, kind as CodeScanKind)),
        complete: true,
        failOnFindings: false,
        suppressedFindings: [],
        excludedFiles: [],
      };
    } else {
      result = await scanCode(
        kind as CodeScanKind,
        {
          repoRoot: scanRoot,
          ...(files ? { files } : {}),
          ...(commitRange ? { commitRange } : {}),
          signal: new AbortController().signal,
        },
        config,
      );
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  } finally {
    stagedCleanup?.();
  }

  const out = formatOutput(
    result,
    {
      kind: kind as CodeScanKind,
      isAgent,
      isCI,
      interactive,
      ...(values.output ? { output: values.output as string } : {}),
    },
    format,
  );
  if (format === "json") {
    const outputPath = values.output as string | undefined;
    if (outputPath !== undefined) {
      writeTextUnderRoot(root, outputPath, out.json + "\n");
    } else {
      console.log(out.json);
    }
  } else {
    const sarifText = JSON.stringify(result.sarif, null, 2);
    if (format === "both") {
      // Emit the normalized JSON document in addition to SARIF. Stdout
      // purity: when SARIF owns stdout the JSON document goes to stderr;
      // when SARIF is written to a file the JSON document owns stdout and
      // the human summary goes to stderr.
      if (out.sarifOutput === "stdout") {
        console.log(sarifText);
        console.error(out.json);
      } else {
        writeTextUnderRoot(root, out.sarifOutput, sarifText);
        console.log(out.json);
        console.error(out.text);
      }
    } else if (out.sarifOutput === "stdout") {
      // Stdout carries only SARIF JSON; the human summary goes to stderr.
      console.log(sarifText);
      console.error(out.text);
    } else {
      writeTextUnderRoot(root, out.sarifOutput, sarifText);
      console.log(out.text);
    }
  }

  if (values.annotate) emitGithubAnnotations(result.findings);

  const failOnFindings = values["no-fail-on-findings"]
    ? false
    : values["fail-on-findings"] !== undefined
      ? Boolean(values["fail-on-findings"])
      : true;
  if (!result.complete) return 1;
  if (failOnFindings && result.failOnFindings) return 1;
  return 0;
}

async function runHook(args: string[], root: string): Promise<number> {
  let values: Record<string, unknown>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        kind: { type: "string" },
        mode: { type: "string", default: "pre-commit" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch {
    console.error(hookUsage);
    return 2;
  }
  const [sub] = positionals;
  if (values.help || sub === "help") {
    console.log(hookUsage);
    return 0;
  }
  if (!sub || !["install", "uninstall"].includes(sub)) {
    console.error(hookUsage);
    return 2;
  }
  const kindArg = values.kind as string | undefined;
  if (!kindArg || !["secrets", "code"].includes(kindArg)) {
    console.error(hookUsage);
    return 2;
  }
  const modeArg = (values.mode as string | undefined) ?? "pre-commit";
  if (!["pre-commit", "pre-push"].includes(modeArg)) {
    console.error(hookUsage);
    return 2;
  }
  const mode = modeArg as HookMode;
  const kind = kindArg as HookKind;
  try {
    if (sub === "install") {
      const path = installHook(root, kind, mode);
      console.log(`Installed ${mode} hook: ${path}`);
    } else {
      uninstallHook(root, kind, mode);
      console.log(`Removed ${mode} hook.`);
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

export async function runCli(run = main): Promise<number> {
  try {
    return await run();
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : "Could not configure Bun Revet Scanner.",
    );
    return 1;
  }
}
if (import.meta.main) process.exitCode = await runCli();
