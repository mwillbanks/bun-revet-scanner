import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";

export type HookKind = "secrets" | "code";
export type HookMode = "pre-commit" | "pre-push";

const REVEPTAG = "revet-hook";

function hookFileName(mode: HookMode): string {
  return mode;
}

const ZERO_SHA = "0000000000000000000000000000000000000000";

function scannerInvoke(kind: HookKind, args: string): string[] {
  // Git does not put the project's node_modules/.bin on PATH in hooks, so
  // resolve the project-local launcher relative to the repo top-level and
  // fall back to `bun run bun-revet-scanner` from the repo root.
  const suffix = args === "" ? "" : ` ${args}`;
  return [
    'repo="$(git rev-parse --show-toplevel)"',
    'bin="$repo/node_modules/.bin/bun-revet-scanner"',
    'if [ -x "$bin" ]; then',
    `  exec "$bin" scan --kind ${kind}${suffix}`,
    "fi",
    'cd "$repo" || exit 1',
    `exec bun run bun-revet-scanner scan --kind ${kind}${suffix}`,
  ];
}

/**
 * Shell script that runs the scanner against the staged content
 * (pre-commit, via --staged) or the files changed since the push target
 * (pre-push, derived from the refs Git passes on stdin).
 */
export function hookScript(kind: HookKind, mode: HookMode): string {
  const tag = `${REVEPTAG}: ${kind} ${mode}`;
  if (mode === "pre-commit") {
    return [
      "#!/bin/sh",
      `# ${tag}`,
      ...scannerInvoke(kind, "--staged"),
      "",
    ].join("\n");
  }
  return [
    "#!/bin/sh",
    `# ${tag}`,
    "# Pre-push stdin lines: <localref> <localsha> <remoteref> <remotesha>.",
    "# Prefer the remote sha being pushed (new commits only); fall back to",
    "# the branch upstream, then to a full scan.",
    'base=""',
    `while read -r localref localsha remoteref remotesha; do`,
    '  [ -z "$localsha" ] && continue',
    `  [ "$localsha" = "${ZERO_SHA}" ] && continue`,
    `  if [ -n "$remotesha" ] && [ "$remotesha" != "${ZERO_SHA}" ]; then`,
    '    base="$remotesha"',
    "    break",
    "  fi",
    "done",
    'if [ -z "$base" ]; then',
    '  base="$(git merge-base HEAD @{upstream} 2>/dev/null)"',
    "fi",
    'if [ -z "$base" ]; then',
    ...scannerInvoke(kind, "").map((line) => `  ${line}`),
    "fi",
    ...scannerInvoke(kind, '--changed "$base"'),
    "",
  ].join("\n");
}

function resolveHooksDir(repoRoot: string): string {
  let output: string;
  try {
    output = execFileSync(
      "git",
      ["-C", repoRoot, "rev-parse", "--git-path", "hooks"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch {
    throw new Error(
      `Not a git repository: ${repoRoot}. Refusing to manage hooks outside a git repository.`,
    );
  }
  const resolved = output.trim();
  if (resolved === "")
    throw new Error(`Could not resolve git hooks directory for: ${repoRoot}`);
  return isAbsolute(resolved) ? resolved : join(repoRoot, resolved);
}

function isRevetHook(content: string, kind: HookKind, mode: HookMode): boolean {
  const header = new RegExp(`^# ${REVEPTAG}: ${kind} ${mode}\\r?$`, "m");
  return header.test(content);
}

/**
 * Writes the hook resolved through Git (`git rev-parse --git-path hooks`,
 * honoring core.hooksPath and worktrees) and returns its path.
 * Refuses to overwrite a non-revet hook, and errors outside a git repository
 * before creating anything.
 */
export function installHook(
  repoRoot: string,
  kind: HookKind,
  mode: HookMode,
): string {
  const hooksDir = resolveHooksDir(repoRoot);
  const path = join(hooksDir, hookFileName(mode));
  if (existsSync(path)) {
    const content = readFileSync(path, "utf8");
    if (!isRevetHook(content, kind, mode))
      throw new Error(
        `Refusing to overwrite non-revet hook at ${path}. Remove it manually if you want to replace it.`,
      );
  }
  mkdirSync(hooksDir, { recursive: true });
  const script = hookScript(kind, mode);
  writeFileSync(path, script);
  chmodSync(path, 0o755);
  return path;
}

/**
 * Removes the revet-managed hook for the given kind/mode, resolving the hooks
 * directory through Git the same way as install.
 * Refuses to remove a non-revet hook, and errors outside a git repository.
 */
export function uninstallHook(
  repoRoot: string,
  kind: HookKind,
  mode: HookMode,
): void {
  const hooksDir = resolveHooksDir(repoRoot);
  const path = join(hooksDir, hookFileName(mode));
  if (!existsSync(path)) return;
  const content = readFileSync(path, "utf8");
  if (!isRevetHook(content, kind, mode))
    throw new Error(`Refusing to remove a non-revet hook at ${path}.`);
  rmSync(path);
}

export { resolveHooksDir };
