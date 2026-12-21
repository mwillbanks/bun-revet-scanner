import { expect, test } from "bun:test";
import { runAudit } from "../src/providers/bun-audit.ts";

test("the audit subprocess receives only the isolated batch and cleans up its lockfile", async () => {
  const packages = ["1.0.0", "2.0.0"].map((version) => ({
    name: "@scope/example",
    version,
  }));
  const { code, output } = await runAudit(packages, AbortSignal.timeout(5000), [
    process.execPath,
    "-e",
    `
    const lock = await Bun.file("bun.lock").json();
    const manifest = await Bun.file("package.json").json();
    console.log(JSON.stringify({
      file:process.cwd()+"/bun.lock",
      specs:Object.values(lock.packages).map(entry=>entry[0]),
      dependencies:Object.values(manifest.dependencies),
      registry:process.env.BUN_CONFIG_REGISTRY
    }));
    process.exitCode=1;`,
  ]);
  expect(code).toBe(1);
  expect(output).toMatchObject({
    specs: ["@scope/example@1.0.0", "@scope/example@2.0.0"],
    dependencies: ["npm:@scope/example@1.0.0", "npm:@scope/example@2.0.0"],
    registry: "https://registry.npmjs.org",
  });
  expect(await Bun.file((output as { file: string }).file).exists()).toBe(
    false,
  );
});
