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

const ZERO_SHA = "0000000000000000000000000000000000000000";

/**
 * Invocation of the scanner as a shell function taking extra scan
 * arguments (`run_scanner --changed ...`): Git does not put the project's
 * node_modules/.bin on PATH in hooks, so resolve the project-local
 * launcher relative to the repo top-level and fall back to
 * `bun run bun-revet-scanner` from the repo root. As the last command of
 * a script the function's return status becomes the script's exit code,
 * so pre-commit can use it directly instead of exec-ing.
 */
function scannerFunction(kind: HookKind): string[] {
  return [
    "run_scanner() {",
    '  repo="$(git rev-parse --show-toplevel)"',
    '  bin="$repo/node_modules/.bin/bun-revet-scanner"',
    '  if [ -x "$bin" ]; then',
    `    "$bin" scan --kind ${kind} "$@"`,
    "    return $?",
    "  fi",
    '  (cd "$repo" || exit 1',
    `   bun run bun-revet-scanner scan --kind ${kind} "$@")`,
    "}",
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
      ...scannerFunction(kind),
      "run_scanner --staged",
      "",
    ].join("\n");
  }
  return [
    "#!/bin/sh",
    `# ${tag}`,
    "# Pre-push stdin lines: <localref> <localsha> <remoteref> <remotesha>.",
    "# Scan every pushed ref (fail fast on the first failing scan): pass the",
    "# pushed local SHA as the diff head so non-checked-out branches/tags",
    "# scan the object being pushed, not HEAD. Prefer the remote SHA being",
    "# updated (new commits only); fall back to the merge-base of the",
    "# pushed SHA with the remote ref (when it exists locally and differs",
    "# from the pushed ref) or with the pushed branch's upstream (then",
    "# HEAD's upstream), then to a full scan for that ref.",
    ...scannerFunction(kind),
    "while read -r localref localsha remoteref remotesha; do",
    '  [ -z "$localsha" ] && continue',
    `  [ "$localsha" = "${ZERO_SHA}" ] && continue`,
    '  base=""',
    `  if [ -n "$remotesha" ] && [ "$remotesha" != "${ZERO_SHA}" ]; then`,
    '    base="$remotesha"',
    "  fi",
    '  if [ -z "$base" ]; then',
    '    if [ "$remoteref" != "$localref" ] && git rev-parse --verify --quiet "$remoteref^{commit}" >/dev/null 2>&1; then',
    '      base="$(git merge-base "$localsha" "$remoteref" 2>/dev/null)"',
    "    fi",
    '    if [ -z "$base" ]; then',
    '      upstream_ref=""',
    '      local_branch="${localref#refs/heads/}"',
    '      if [ "$local_branch" != "$localref" ]; then',
    '        upstream_ref="$(git rev-parse --abbrev-ref "${local_branch}@{upstream}" 2>/dev/null)"',
    "      fi",
    '      if [ -z "$upstream_ref" ]; then',
    "        upstream_ref=\"$(git rev-parse --abbrev-ref '@{upstream}' 2>/dev/null)\"",
    "      fi",
    '      if [ -n "$upstream_ref" ]; then',
    '        base="$(git merge-base "$localsha" "$upstream_ref" 2>/dev/null)"',
    "      fi",
    "    fi",
    "  fi",
    '  if [ -z "$base" ]; then',
    "    run_scanner </dev/null || exit 1",
    "  else",
    '    run_scanner --changed "$base" --changed-head "$localsha" </dev/null || exit 1',
    "  fi",
    "done",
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
  const header = `# ${REVEPTAG}: ${kind} ${mode}`;
  return content.split("\n").some((line) => line.replace(/\r$/, "") === header);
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
  const path = join(hooksDir, mode);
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
  const path = join(hooksDir, mode);
  if (!existsSync(path)) return;
  const content = readFileSync(path, "utf8");
  if (!isRevetHook(content, kind, mode))
    throw new Error(`Refusing to remove a non-revet hook at ${path}.`);
  rmSync(path);
}
