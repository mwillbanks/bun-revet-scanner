import { $ } from "bun";

type Coverage = Map<string, boolean>;

async function readCoverage(
  filename: string,
  roots: readonly string[],
  trackedFiles: ReadonlySet<string>,
): Promise<Coverage> {
  const lines = new Map<string, boolean>();
  let source: string | undefined;
  let records = 0;
  for (const row of (await Bun.file(filename).text()).split(/\r?\n/)) {
    if (row.startsWith("SF:")) {
      source = row.slice(3);
      if (
        !roots.some((root) => source?.startsWith(root)) ||
        !trackedFiles.has(source)
      ) {
        throw new Error(`${filename}: unexpected source path ${source}`);
      }
    } else if (row.startsWith("DA:")) {
      const match = /^DA:([1-9]\d*),(\d+)(?:,.*)?$/.exec(row);
      if (!source || !match)
        throw new Error(`${filename}: invalid line record`);
      const key = `${source}:${match[1]}`;
      lines.set(key, Boolean(lines.get(key)) || Number(match[2]) > 0);
    } else if (row === "end_of_record") {
      if (!source) throw new Error(`${filename}: unexpected end of record`);
      source = undefined;
      records++;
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
