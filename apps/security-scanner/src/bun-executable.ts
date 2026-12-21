// In a standalone build process.execPath is the scanner, not the Bun CLI.
export function bunExecutable(main = Bun.main, resolve = Bun.which): string {
  if (!main.includes("$bunfs")) return process.execPath;
  const bun = resolve("bun");
  if (!bun) throw new Error("Bun 1.5 is required on PATH.");
  return bun;
}
