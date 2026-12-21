import type { Finding } from "./adapter.ts";
import type { CodeScanFinding } from "./code-adapter.ts";
import type { DependencyIgnore, FindingIgnore } from "./config.ts";

export interface SuppressedDependencyFinding {
  finding: Finding;
  reason: string;
}

export interface SuppressedCodeFinding extends CodeScanFinding {
  reason: string;
}

export function normalizePath(path: string): string {
  const normalized = path.replaceAll("\\", "/");
  return normalized.startsWith("./") ? normalized.slice(2) : normalized;
}

export function pathMatchesGlob(pattern: string, file: string): boolean {
  const target = normalizePath(file);
  const normalizedPattern = normalizePath(pattern);
  // A slash-less pattern such as "*.test.ts" names a basename at any
  // depth; encode that in the Bun.Glob pattern instead of matching by
  // hand. "**/*.test.ts" also matches a top-level "*.test.ts" file.
  const effectivePattern = normalizedPattern.includes("/")
    ? normalizedPattern
    : `**/${normalizedPattern}`;
  return new Bun.Glob(effectivePattern).match(target);
}

function versionMatches(constraint: string, version: string): boolean {
  if (constraint === version) return true;
  // Bun 1.4.5's Bun.semver.satisfies returns true for invalid ranges and
  // exposes no validRange() (only satisfies/order), so an invalid range
  // would match every version. Probe with native satisfies: invalid
  // ranges (like true wildcards) satisfy every version. A match-all
  // constraint is only a range when it is wildcard-shaped.
  const matchesAll =
    Bun.semver.satisfies("0.0.0", constraint) &&
    Bun.semver.satisfies("999.999.999", constraint);
  if (matchesAll && !/^[0-9^~><=\s|*xXv.-]+$/i.test(constraint)) return false;
  return Bun.semver.satisfies(version, constraint);
}

export function dependencyIgnoreMatches(
  finding: Finding,
  ignore: DependencyIgnore,
): boolean {
  if (finding.package.name !== ignore.package) return false;
  if (
    ignore.version !== undefined &&
    !versionMatches(ignore.version, finding.package.version)
  )
    return false;
  if (ignore.id === undefined) return true;
  const wanted = ignore.id.toLowerCase();
  return [finding.id, ...(finding.aliases ?? [])].some(
    (id) => id.toLowerCase() === wanted,
  );
}

export function filterDependencyIgnores(
  findings: Finding[],
  ignores: DependencyIgnore[],
): { findings: Finding[]; suppressed: SuppressedDependencyFinding[] } {
  const kept: Finding[] = [];
  const suppressed: SuppressedDependencyFinding[] = [];
  for (const finding of findings) {
    const ignore = ignores.find((item) =>
      dependencyIgnoreMatches(finding, item),
    );
    if (ignore) suppressed.push({ finding, reason: ignore.reason });
    else kept.push(finding);
  }
  return { findings: kept, suppressed };
}

export function findingIgnoreMatches(
  finding: CodeScanFinding,
  ignore: FindingIgnore,
): boolean {
  if (
    ignore.match_key !== undefined &&
    (finding.tool !== "betterleaks" || finding.matchKey !== ignore.match_key)
  )
    return false;
  if (ignore.rule_id !== undefined && finding.ruleId !== ignore.rule_id)
    return false;
  if (ignore.path !== undefined && !pathMatchesGlob(ignore.path, finding.file))
    return false;
  return true;
}

export function isPathExcluded(
  file: string,
  excludePaths: string[],
  ignores: FindingIgnore[],
): boolean {
  if (excludePaths.some((pattern) => pathMatchesGlob(pattern, file)))
    return true;
  // A path-only ignore entry excludes the file itself; rule-scoped
  // entries need a finding to match against.
  return ignores.some(
    (ignore) =>
      ignore.rule_id === undefined &&
      ignore.path !== undefined &&
      pathMatchesGlob(ignore.path, file),
  );
}

export function filterCodeFindings(
  findings: CodeScanFinding[],
  excludePaths: string[],
  ignores: FindingIgnore[],
): { findings: CodeScanFinding[]; suppressed: SuppressedCodeFinding[] } {
  const kept: CodeScanFinding[] = [];
  const suppressed: SuppressedCodeFinding[] = [];
  for (const finding of findings) {
    const pattern = excludePaths.find((item) =>
      pathMatchesGlob(item, finding.file),
    );
    if (pattern) {
      suppressed.push({
        ...finding,
        reason: `Excluded by exclude_paths pattern "${pattern}".`,
      });
      continue;
    }
    const ignore = ignores.find((item) => findingIgnoreMatches(finding, item));
    if (ignore) suppressed.push({ ...finding, reason: ignore.reason });
    else kept.push(finding);
  }
  return { findings: kept, suppressed };
}
