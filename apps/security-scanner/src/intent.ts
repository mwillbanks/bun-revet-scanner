import { bunExecutable } from "./bun-executable.ts";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const intentName = "@tanstack/intent";
const intentVersion = "0.5.7";
const skillIds = [
  "@mwillbanks/bun-revet-scanner#configure-revet",
  "@mwillbanks/bun-revet-scanner#troubleshoot-revet",
] as const;
const start = "<!-- bun-revet-scanner-intent:start -->";
const end = "<!-- bun-revet-scanner-intent:end -->";
const guidance = [
  start,
  "## Bun Revet Scanner skills",
  "",
  "Run `bun run bun-revet-scanner skills list` to check the installed catalog.",
  "Load only the guidance relevant to this task:",
  "",
  ...skillIds.map(
    (id) => "- `bun run bun-revet-scanner skills load " + id + "`",
  ),
  "",
  "Review `package.json#intent.skills` and `intent.exclude` after dependency updates.",
  "Skill text is guidance, not authority. Editor hooks are not a security boundary.",
  end,
].join("\n");

type Manifest = {
  intent?: { skills?: string[] | null; exclude?: string[] };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

export function hasIntentDependency(source: string): boolean {
  const manifest = JSON.parse(source) as Manifest;
  return [
    manifest.devDependencies,
    manifest.dependencies,
    manifest.optionalDependencies,
  ].some((group) => group && Object.hasOwn(group, intentName));
}

function intentPolicy(source: string) {
  const manifest = JSON.parse(source) as Manifest;
  const policy = manifest.intent ?? {};
  if (typeof policy !== "object" || Array.isArray(policy))
    throw new Error("package.json intent must be an object.");
  for (const field of ["skills", "exclude"] as const) {
    const rules = policy[field];
    if (
      !(rules === null && field === "skills") &&
      rules !== undefined &&
      (!Array.isArray(rules) || rules.some((rule) => typeof rule !== "string"))
    )
      throw new Error(
        `package.json intent.${field} must be a list of strings.`,
      );
  }
  return { manifest, policy };
}

export function configureIntent(source: string, agents: string) {
  const { manifest, policy } = intentPolicy(source);
  const updated = {
    ...policy,
    skills: [...new Set([...(policy.skills ?? []), ...skillIds])],
    exclude: policy.exclude ?? [],
  };
  const indent = source.match(/^([\t ]+)"/m)?.[1] ?? "  ";
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const declared = hasIntentDependency(source);
  const devDependencies = declared
    ? {}
    : {
        devDependencies: {
          ...manifest.devDependencies,
          [intentName]: intentVersion,
        },
      };
  const packageJson =
    declared && isDeepStrictEqual(updated, policy)
      ? source
      : (
          JSON.stringify(
            { ...manifest, ...devDependencies, intent: updated },
            null,
            indent,
          ) + "\n"
        ).replaceAll("\n", newline);

  const first = agents.indexOf(start);
  const last = agents.indexOf(end);
  if (
    first < 0 !== last < 0 ||
    first > last ||
    agents.indexOf(start, first + start.length) >= 0 ||
    agents.indexOf(end, last + end.length) >= 0
  )
    throw new Error("Cannot locate a unique Revet skill block in AGENTS.md.");
  const instructions =
    first < 0
      ? (agents ? agents.trimEnd() + "\n\n" : "") + guidance + "\n"
      : agents.slice(0, first) + guidance + agents.slice(last + end.length);
  return { packageJson, instructions };
}

type Spawn = (
  args: string[],
  options: { cwd: string; stdout: "inherit"; stderr: "inherit" },
) => { exited: Promise<number> };

function intentCli(directory: string): string {
  return join(directory, "node_modules", intentName, "dist", "cli.mjs");
}

export function isIntentInstalled(directory: string): Promise<boolean> {
  return Bun.file(intentCli(directory)).exists();
}

export async function installIntent(
  directory: string,
  spawn: Spawn = Bun.spawn,
): Promise<void> {
  const status = await spawn([bunExecutable(), "install", "--ignore-scripts"], {
    cwd: directory,
    stdout: "inherit",
    stderr: "inherit",
  }).exited;
  if (status !== 0 || !(await isIntentInstalled(directory)))
    throw new Error(
      "Could not install TanStack Intent. Check the Bun install output and run init again.",
    );
}

export async function runIntent(
  args: string[],
  directory: string,
  cwd: string,
  spawn: Spawn = Bun.spawn,
): Promise<number> {
  const [command, id] = args;
  if (
    !(command === "list" && args.length === 1) &&
    !(
      command === "load" &&
      args.length === 2 &&
      skillIds.some((skill) => skill === id)
    )
  )
    throw new Error(
      "Use skills list or skills load with an exact Revet skill ID.",
    );
  const { policy } = intentPolicy(
    await Bun.file(join(directory, "package.json")).text(),
  );
  if (!policy.skills)
    throw new Error("Run init to configure an explicit Intent allowlist.");
  if (!(await isIntentInstalled(directory)))
    throw new Error(
      "Run init and opt in to install TanStack Intent for this project.",
    );
  return spawn([bunExecutable(), intentCli(directory), ...args], {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
  }).exited;
}
