import { expect, test } from "bun:test";
import { affectedSuites } from "./affected-tests.ts";

test("selects only affected package suites", () => {
  expect(affectedSuites(["apps/docs/content/setup.md"])).toEqual([
    "apps/docs/tests",
  ]);
  expect(affectedSuites(["apps/security-scanner/src/cli.ts"])).toEqual([
    "apps/security-scanner/tests",
  ]);
  expect(
    affectedSuites([
      "apps/docs/content/setup.md",
      "apps/security-scanner/src/cli.ts",
    ]),
  ).toEqual(["apps/docs/tests", "apps/security-scanner/tests"]);
});

test("shared changes select all suites and unrelated paths select none", () => {
  expect(affectedSuites(["package.json"])).toEqual([
    "apps/docs/tests",
    "apps/security-scanner/tests",
    "scripts",
  ]);
  expect(affectedSuites([".github/workflows/ci.yml"])).toEqual([]);
});
