import { Database } from "bun:sqlite";
import { expect, jest, test } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FindingCache } from "../src/cache.ts";
import { parseConfig } from "../src/config.ts";
import { scanPackages } from "../src/coordinator.ts";
import { scanner } from "../src/index.ts";
import { WorkerRunner } from "../src/runner.ts";
const pkg = {
  name: "is-number",
  version: "7.0.0",
  tarball: "https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz",
};
test("Bun can invoke the exported installer hook with no packages", async () => {
  expect(scanner.version).toBe("1");
  expect(await scanner.scan({ packages: [] })).toEqual([]);
});
test("native worker pool loads packed-style plugin URLs and cleans up on completion", async () => {
  const runner = new WorkerRunner(1);
  try {
    const result = await runner.run(
      {
        provider: "local",
        packages: [pkg],
        plugin: {
          module: new URL("./fixtures/core-plugin.ts", import.meta.url).href,
          options: {},
        },
      },
      AbortSignal.timeout(2000),
    );
    expect(result).toMatchObject({
      complete: true,
      findings: [{ id: "FIXTURE" }],
    });
  } finally {
    runner.close();
  }
});
test("native scanner clears its deadline after a fail-open scan", async () => {
  const diagnostics: string[] = [];
  const originalError = console.error;
  const verification = Promise.withResolvers<boolean>();
  jest.useFakeTimers({ now: 0 });
  console.error = (message) => diagnostics.push(message);
  try {
    const scan = scanPackages([pkg], parseConfig({ fail_mode: "open" }), {
      cache: null,
      verify: () => verification.promise,
    });
    const pendingDuringScan = jest.getTimerCount();
    verification.resolve(false);

    expect(await scan).toEqual([]);
    expect(diagnostics).toEqual([
      expect.stringContaining("required provider coverage unavailable"),
    ]);
    expect(pendingDuringScan).toBe(1);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    console.error = originalError;
    jest.useRealTimers();
  }
});
test("persistent default cache rejects corrupted results and creates private directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "revet-cache-integration-"));
  const previous = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = root;
  let cache: FindingCache | undefined;
  let database: Database | undefined;
  try {
    cache = new FindingCache();
    const cacheDirectory = join(root, "bun-revet-scanner");
    expect((await stat(cacheDirectory)).mode & 0o077).toBe(0);
    cache.put("osv", pkg, [], 100, 1);
    expect(cache.get("osv", pkg, 100)).toEqual([]);
    database = new Database(join(cacheDirectory, "findings-v1.sqlite"));
    database.query("UPDATE findings SET value = ?").run("{}");
    expect(cache.get("osv", pkg, 100)).toBeUndefined();
    database.query("UPDATE findings SET value = ?").run("malformed");
    expect(cache.get("osv", pkg, 100)).toBeUndefined();
  } finally {
    database?.close();
    cache?.close();
    if (previous === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = previous;
    await rm(root, { recursive: true, force: true });
  }
});
