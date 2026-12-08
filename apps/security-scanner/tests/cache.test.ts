import { expect, test } from "bun:test";
import { FindingCache, openCache } from "../src/cache.ts";
const pkg = { name: "public", version: "1.0.0" };
const findings = [
  {
    id: "CVE-1",
    package: pkg,
    description: "fixture",
    severity: "critical" as const,
  },
];
test("SQLite cache isolates provider and version and expires at exact boundary", () => {
  const cache = new FindingCache(":memory:");
  try {
    expect(cache.get("osv", pkg, 100)).toBeUndefined();
    cache.put("osv", pkg, findings, 100, 1);
    expect(cache.get("osv", pkg, 1099)).toEqual(findings);
    expect(cache.get("osv", pkg, 1100)).toBeUndefined();
    expect(cache.get("npm", pkg, 100)).toBeUndefined();
    expect(cache.get("osv", { ...pkg, version: "2.0.0" }, 100)).toBeUndefined();
    cache.put("socket", pkg, findings, 100, 1);
    expect(cache.get("socket", pkg, 100)).toBeUndefined();
    cache.put("npm", pkg, [], 100, 0);
    expect(cache.get("npm", pkg, 100)).toBeUndefined();
    cache.put("npm", pkg, [], 100, 1);
    expect(cache.get("npm", pkg, 100)).toEqual([]);
  } finally {
    cache.close();
  }
  expect(cache.get("osv", pkg, 100)).toBeUndefined();
  expect(() => cache.put("osv", pkg, findings, 100, 1)).not.toThrow();
});
test("corrupted cached metadata is a miss rather than an aggregation failure", () => {
  const cache = new FindingCache(":memory:");
  try {
    const valid = {
      ...findings[0]!,
      aliases: ["GHSA-1"],
      level: "fatal" as const,
      url: "https://osv.dev/CVE-1",
    };
    cache.put("osv", pkg, [valid], 100, 1);
    expect(cache.get("osv", pkg, 100)).toEqual([valid]);
    const malformed: unknown[] = [
      null,
      "not-a-finding",
      { ...valid, id: 1 },
      { ...valid, description: null },
      { ...valid, url: 1 },
      { ...valid, aliases: "GHSA-1" },
      { ...valid, aliases: [1] },
      { ...valid, level: "ignore" },
      { ...valid, severity: "invented" },
      { ...valid, package: { ...pkg, version: "2.0.0" } },
    ];
    for (const value of malformed) {
      cache.put("osv", pkg, [value] as typeof findings, 100, 1);
      expect(cache.get("osv", pkg, 100)).toBeUndefined();
    }
  } finally {
    cache.close();
  }
});
test("cache opening fails safely for unusable paths", () => {
  expect(openCache("/dev/null/unwritable.sqlite")).toBeUndefined();
  const cache = openCache(":memory:");
  expect(cache).toBeDefined();
  cache?.close();
});
