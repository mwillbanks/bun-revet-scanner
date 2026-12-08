#!/usr/bin/env bun
import {
  closeSync,
  fchmodSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { type Readable, Writable } from "node:stream";
import { isDeepStrictEqual, parseArgs } from "node:util";
import manifest from "../package.json" with { type: "json" };
import {
  BUILTIN_PROVIDERS,
  DEFAULT_CONFIG,
  SECRET_SERVICE,
  enabledProviders,
  findProjectRoot,
  loadConfig,
  type ScannerConfig,
} from "./config.ts";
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
};

function setScannerValues(
  text: string,
  section: string,
  values: Record<string, boolean | number | string>,
): string {
  const original = Bun.TOML.parse(text) as Record<
    string,
    Record<string, unknown>
  >;
  const [parent, child] = section.split(".");
  const outer = original[parent!] ?? {};
  const current = (child ? outer[child] : outer) as
    Record<string, unknown> | undefined;
  const next = { ...current, ...values };
  if (isDeepStrictEqual(next, current)) return text;

  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const escaped = section.replaceAll(".", "\\.");
  const header = new RegExp(
    `^[\\t ]*\\[${escaped}\\][\\t ]*(?:#[^\\r\\n]*)?(?=\\r?$)`,
    "gm",
  );
  const [match, duplicate] = [...text.matchAll(header)];
  if (duplicate) throw new Error(`Cannot locate a unique [${section}] table.`);
  let updated: string;
  if (!match) {
    updated =
      text +
      (text && !text.endsWith(newline) ? newline : "") +
      (text ? newline : "") +
      Bun.TOML.stringify(
        child
          ? { [parent!]: { [child]: values } }
          : {
              [section]: values,
            },
      ).replaceAll("\n", newline);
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

  const expected = {
    ...original,
    [parent!]: child ? { ...outer, [child]: next } : next,
  };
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
    adapters: BUILTIN_PROVIDERS,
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
  "Usage: bun-revet-scanner init [--dry-run] [--color=auto|always|never]\n" +
  "       bun-revet-scanner skills list | load <skill-id>\n" +
  "       bun-revet-scanner --help | --version";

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
          `Enabled adapters: socket, osv, npm (comma-separated) [${defaults.join(",")}]: `,
        )
      ).trim()
    : "";
  const chosen = adapters
    ? adapters.split(",").map((name) => name.trim())
    : defaults;
  if (
    chosen.some((name) => !BUILTIN_PROVIDERS.some((option) => option === name))
  )
    throw new Error("Choose adapter names from socket, osv, and npm.");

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
  return { adapters: chosen, mode, quorum };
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

function openInteractiveTerminal(): Terminal {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      "Apply setup in an interactive terminal, or use --dry-run to preview it.",
    );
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
): Promise<number> {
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
  const directory = root ?? (await findProjectRoot());
  const current = await loadConfig(directory, {});
  const terminal = values["dry-run"] ? undefined : openTerminal();
  try {
    const selection = await chooseSetup(current, terminal);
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
      !terminal ||
      !/^y(?:es)?$/i.test(
        (await terminal.question("Apply these changes? [y/N] ")).trim(),
      )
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
