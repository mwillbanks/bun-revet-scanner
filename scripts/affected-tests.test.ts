import { expect, test } from "bun:test";
import { affectedSuites, testEnvironment } from "./affected-tests.ts";

test("isolate Git fixtures from the pushing worktree", () => {
  const hook = {
    GIT_DIR: "/checkout/.git/worktrees/topic",
    GIT_COMMON_DIR: "/checkout/.git",
    GIT_WORK_TREE: "/topic",
    GIT_INDEX_FILE: "/topic/index",
    GIT_OBJECT_DIRECTORY: "/checkout/.git/objects",
    GIT_CONFIG_GLOBAL: "/dev/null",
    PATH: "/bin",
  };
  expect(testEnvironment(hook)).toEqual({
    GIT_CONFIG_GLOBAL: "/dev/null",
    PATH: "/bin",
    AGENT: "1",
  });
  expect(hook.GIT_DIR).toBe("/checkout/.git/worktrees/topic");
});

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
