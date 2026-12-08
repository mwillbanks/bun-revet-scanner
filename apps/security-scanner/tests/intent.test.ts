import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configureIntent, installIntent, runIntent } from "../src/intent.ts";

test("creates an exact allowlist and preserves exclusions and surrounding guidance", () => {
  const source = '{"name":"consumer"}';
  const initial = configureIntent(source, "");
  const saved = JSON.parse(initial.packageJson);
  const policy = saved.intent;
  expect(saved.devDependencies).toEqual({ "@tanstack/intent": "0.5.7" });
  expect(saved.dependencies).toBeUndefined();
  expect(policy.exclude).toEqual([]);
  expect(policy.skills).toEqual([
    "@mwillbanks/bun-revet-scanner#configure-revet",
    "@mwillbanks/bun-revet-scanner#troubleshoot-revet",
  ]);

  const withExisting = JSON.stringify({
    name: "consumer",
    devDependencies: { "@tanstack/intent": "0.5.5" },
    intent: {
      skills: policy.skills,
      exclude: ["@mwillbanks/bun-revet-scanner#troubleshoot-revet"],
    },
  });
  const instructions = "# Existing\n\n" + initial.instructions + "\n# Footer\n";
  expect(configureIntent(withExisting, instructions)).toEqual({
    packageJson: withExisting,
    instructions,
  });
  expect(() => configureIntent('{"intent":[]}', "")).toThrow(
    "must be an object",
  );
  expect(() => configureIntent('{"intent":{"exclude":"*"}}', "")).toThrow(
    "must be a list",
  );
  expect(() => configureIntent(source, initial.instructions.repeat(2))).toThrow(
    "unique Revet skill block",
  );
});

test("requires explicit permission and delegates only supported requests to Intent", async () => {
  const directory = await mkdtemp(join(tmpdir(), "revet-intent-"));
  const manifest = join(directory, "package.json");
  const calls: string[][] = [];
  const spawn = (args: string[]) => {
    calls.push(args);
    return { exited: Promise.resolve(0) };
  };
  try {
    await Bun.write(manifest, '{"name":"fixture"}');
    await expect(
      runIntent(["list"], directory, directory, spawn),
    ).rejects.toThrow("explicit Intent allowlist");
    await expect(
      runIntent(["load", "other#unapproved"], directory, directory, spawn),
    ).rejects.toThrow("exact Revet skill ID");
    expect(calls).toEqual([]);

    await Bun.write(
      manifest,
      configureIntent('{"name":"fixture"}', "").packageJson,
    );
    await expect(
      runIntent(["list"], directory, directory, spawn),
    ).rejects.toThrow("opt in to install TanStack Intent");
    const localIntent = join(directory, "node_modules/@tanstack/intent/dist");
    await mkdir(localIntent, { recursive: true });
    await Bun.write(join(localIntent, "cli.mjs"), "");
    await expect(
      installIntent(directory, () => ({ exited: Promise.resolve(1) })),
    ).rejects.toThrow("Could not install TanStack Intent");
    await installIntent(directory, spawn);
    expect(calls.pop()?.slice(1)).toEqual(["install", "--ignore-scripts"]);
    expect(await runIntent(["list"], directory, directory, spawn)).toBe(0);
    expect(
      await runIntent(
        ["load", "@mwillbanks/bun-revet-scanner#configure-revet"],
        directory,
        directory,
        spawn,
      ),
    ).toBe(0);
    expect(calls[0]?.[1]).toEndWith("/dist/cli.mjs");
    expect(calls.map((call) => call.slice(2))).toEqual([
      ["list"],
      ["load", "@mwillbanks/bun-revet-scanner#configure-revet"],
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
