import { $ } from "bun";
import { resolve, sep } from "node:path";

type Coverage = Map<string, boolean>;

async function readCoverage(
  filename: string,
  roots: readonly string[],
  trackedFiles: ReadonlySet<string>,
): Promise<Coverage> {
  const lines = new Map<string, boolean>();
  const repoRoot = process.cwd();
  let source: string | undefined;
  let ignored = false;
  let records = 0;
  for (const row of (await Bun.file(filename).text()).split(/\r?\n/)) {
    if (row.startsWith("SF:")) {
      source = row.slice(3);
      // Fixture modules written to the temp directory (custom adapters,
      // plugins) are imported by tests and appear in coverage, but they
      // are not repository sources — skip their records entirely.
      const absolute = resolve(repoRoot, source);
      ignored = absolute !== repoRoot && !absolute.startsWith(repoRoot + sep);
      if (
        !ignored &&
        (!roots.some((root) => source?.startsWith(root)) ||
          !trackedFiles.has(source))
      ) {
        throw new Error(`${filename}: unexpected source path ${source}`);
      }
    } else if (row.startsWith("DA:")) {
      if (ignored) continue;
      const match = /^DA:([1-9]\d*),(\d+)(?:,.*)?$/.exec(row);
      if (!source || !match)
        throw new Error(`${filename}: invalid line record`);
      const key = `${source}:${match[1]}`;
      lines.set(key, Boolean(lines.get(key)) || Number(match[2]) > 0);
    } else if (row === "end_of_record") {
      if (!source) throw new Error(`${filename}: unexpected end of record`);
      source = undefined;
      if (!ignored) records++;
      ignored = false;
    }
  }
  if (source || records === 0 || lines.size === 0) {
    throw new Error(`${filename}: empty or incomplete LCOV report`);
  }
  return lines;
}

const trackedFiles = new Set((await $`git ls-files -z`.text()).split("\0"));
const scanner = ["apps/security-scanner/src/"];
const docs = ["apps/docs/src/", "apps/docs/scripts/"];
const [full, unit, integration] = await Promise.all([
  readCoverage("coverage/lcov.info", scanner, trackedFiles),
  readCoverage("coverage/scanner-unit/lcov.info", scanner, trackedFiles),
  readCoverage("coverage/scanner-integration/lcov.info", scanner, trackedFiles),
  readCoverage("coverage/docs/lcov.info", docs, trackedFiles),
]);

const union = new Set([...unit.keys(), ...integration.keys()]);
if (union.size !== full.size) {
  throw new Error(
    "Scanner lane coverage does not contain the same lines as full coverage",
  );
}
for (const [line, hit] of full) {
  if (
    !union.has(line) ||
    hit !== Boolean(unit.get(line) || integration.get(line))
  ) {
    throw new Error(
      `Scanner lane coverage differs from full coverage at ${line}`,
    );
  }
}
console.log(
  `Verified all three LCOV uploads and ${union.size} scanner line records.`,
);
