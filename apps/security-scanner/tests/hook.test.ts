import { describe, expect, test } from "bun:test";
import { hookScript } from "../src/hook.ts";

// Unit suite: pure script-generation assertions only. Cases that spawn real
// git (install/uninstall against a repository, executing the generated
// hook) live in cli-scan.integration.test.ts.

const ZERO_SHA = "0000000000000000000000000000000000000000";

describe("hookScript", () => {
  test("pre-commit script scans staged content via the project-local launcher", () => {
    const script = hookScript("secrets", "pre-commit");
    // Pre-commit reuses the shared run_scanner function form; as the last
    // line its return status becomes the script's exit code.
    expect(script).toContain("run_scanner() {");
    expect(script.trimEnd().endsWith("run_scanner --staged")).toBe(true);
    expect(script).toContain("bun run bun-revet-scanner scan --kind secrets");
    expect(script).toContain('bin="$repo/node_modules/.bin/bun-revet-scanner"');
    expect(script).not.toContain("exec");
    expect(script).not.toContain("--files");
  });

  test("pre-push script scans every ref, passing each pushed local SHA as the diff head", () => {
    const script = hookScript("code", "pre-push");
    expect(script).toContain("bun run bun-revet-scanner scan --kind code");
    expect(script).toContain("--changed");
    expect(script).toContain('--changed-head "$localsha"');
    expect(script).toContain("read -r localref localsha remoteref remotesha");
    expect(script).toContain(ZERO_SHA);
    expect(script).toContain('base="$remotesha"');
    // Falls back to a locally existing remote ref, then the pushed
    // branch's upstream (refs/heads/ stripped: "<full-ref>@{upstream}"
    // does not resolve), then HEAD's upstream, then a full scan.
    expect(script).toContain('git merge-base "$localsha" "$remoteref"');
    expect(script).toContain(
      'git rev-parse --verify --quiet "$remoteref^{commit}"',
    );
    expect(script).toContain('local_branch="${localref#refs/heads/}"');
    expect(script).toContain('"${local_branch}@{upstream}"');
    expect(script).toContain('git merge-base "$localsha" "$upstream_ref"');
    expect(script).toContain("'@{upstream}'");
    expect(script).toContain("run_scanner </dev/null || exit 1");
    expect(script).toContain("run_scanner --changed");
  });

  test("pre-push script does not stop after the first pushed ref", () => {
    const script = hookScript("secrets", "pre-push");
    // No early exit from the loop body: every stdin line is processed and
    // the scanner runs per ref (fail-fast via `|| exit 1`).
    expect(script).not.toContain("break");
    expect(
      script.match(/while read -r localref localsha remoteref remotesha; do/),
    ).not.toBeNull();
    expect(
      script.match(
        /run_scanner --changed "\$base" --changed-head "\$localsha" <\/dev\/null \|\| exit 1/,
      ),
    ).not.toBeNull();
    const lines = script.split("\n");
    const loopStart = lines.findIndex((line) =>
      line.startsWith("while read -r localref"),
    );
    const loopEnd = lines.indexOf("done", loopStart);
    expect(loopStart).toBeGreaterThan(-1);
    expect(loopEnd).toBeGreaterThan(loopStart);
    const loopBody = lines.slice(loopStart, loopEnd).join("\n");
    expect(loopBody).toContain("continue");
    expect(loopBody).not.toContain("break");
  });

  test("generated scripts are POSIX sh with the exact revet header line", () => {
    for (const mode of ["pre-commit", "pre-push"] as const) {
      const script = hookScript("secrets", mode);
      expect(script.startsWith("#!/bin/sh\n")).toBe(true);
      expect(script.split("\n")[1]).toBe(`# revet-hook: secrets ${mode}`);
    }
  });
});
