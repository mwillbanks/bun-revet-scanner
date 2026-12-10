import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

export type HookKind = "secrets" | "code";
export type HookMode = "pre-commit" | "pre-push";

const REVEPTAG = "revet-hook";

function hookFileName(mode: HookMode): string {
  return mode;
}

/**
 * Shell script that runs the scanner against the files changed in this commit
 * (pre-commit) or the files changed since the merge-base with the push target
 * (pre-push).
 */
export function hookScript(kind: HookKind, mode: HookMode): string {
  const tag = `${REVEPTAG}: ${kind} ${mode}`;
  if (mode === "pre-commit") {
    return [
      "#!/bin/sh",
      `# ${tag}`,
      'files="$(git diff --cached --name-only --diff-filter=d)"',
      '[ -z "$files" ] && exit 0',
      `exec bun-revet-scanner scan --kind ${kind} --files "$files"`,
      "",
    ].join("\n");
  }
  return [
    "#!/bin/sh",
    `# ${tag}`,
    'base="$(git merge-base HEAD @{upstream} 2>/dev/null)"',
    'if [ -z "$base" ]; then',
    `  exec bun-revet-scanner scan --kind ${kind}`,
    "fi",
    `exec bun-revet-scanner scan --kind ${kind} --changed "$base"`,
    "",
  ].join("\n");
}

function hooksDir(repoRoot: string): string {
  const dir = join(repoRoot, ".git", "hooks");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function isRevetHook(content: string, kind: HookKind, mode: HookMode): boolean {
  return content.includes(`${REVEPTAG}: ${kind} ${mode}`);
}

/**
 * Writes .git/hooks/<mode> for the given kind and returns its path.
 * Refuses to overwrite a non-revet hook.
 */
export function installHook(
  repoRoot: string,
  kind: HookKind,
  mode: HookMode,
): string {
  const path = join(hooksDir(repoRoot), hookFileName(mode));
  if (existsSync(path)) {
    const content = readFileSync(path, "utf8");
    if (!isRevetHook(content, kind, mode))
      throw new Error(
        `Refusing to overwrite non-revet hook at ${path}. Remove it manually if you want to replace it.`,
      );
  }
  const script = hookScript(kind, mode);
  writeFileSync(path, script);
  chmodSync(path, 0o755);
  return path;
}

/**
 * Removes the revet-managed hook for the given kind/mode.
 * Refuses to remove a non-revet hook.
 */
export function uninstallHook(
  repoRoot: string,
  kind: HookKind,
  mode: HookMode,
): void {
  const path = join(hooksDir(repoRoot), hookFileName(mode));
  if (!existsSync(path)) return;
  const content = readFileSync(path, "utf8");
  if (!isRevetHook(content, kind, mode))
    throw new Error(`Refusing to remove non-revet hook at ${path}.`);
  rmSync(path);
}
