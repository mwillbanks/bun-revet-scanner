/**
 * Selects test suites for the pushed commit range. A shared or tooling change
 * runs every suite; package-local changes run only that package's tests.
 */
export function affectedSuites(files: readonly string[]): string[] {
  const selected = new Set<string>();
  for (const file of files) {
    if (file.startsWith("apps/docs/")) selected.add("apps/docs/tests");
    else if (file.startsWith("apps/security-scanner/"))
      selected.add("apps/security-scanner/tests");
    else if (file.startsWith("scripts/") || !file.includes("/")) {
      selected.add("apps/docs/tests");
      selected.add("apps/security-scanner/tests");
      selected.add("scripts");
    }
  }
  return [...selected].sort();
}

async function changedFiles(fromRef: string, toRef: string): Promise<string[]> {
  const child = Bun.spawn(
    ["git", "diff", "--name-only", "-z", fromRef + "..." + toRef, "--"],
    {
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [bytes, error, exit] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exit !== 0)
    throw new Error("Cannot resolve pushed range: " + error.trim());
  return new TextDecoder().decode(bytes).split("\0").filter(Boolean);
}

if (import.meta.main) {
  const [fromRef, toRef] = Bun.argv.slice(2);
  if (!fromRef || !toRef || fromRef.startsWith("-") || toRef.startsWith("-"))
    throw new Error("Usage: bun scripts/affected-tests.ts <from-ref> <to-ref>");
  const suites = affectedSuites(await changedFiles(fromRef, toRef));
  if (suites.length) {
    const child = Bun.spawn(
      [
        process.execPath,
        "--config=./scripts/integration.bunfig.toml",
        "test",
        "--bail",
        ...suites,
      ],
      {
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
        env: { ...process.env, AGENT: "1" },
      },
    );
    process.exitCode = await child.exited;
  }
}
