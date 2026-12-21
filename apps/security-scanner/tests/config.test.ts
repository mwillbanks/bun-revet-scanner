import { expect, test } from "bun:test";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_CONFIG,
  enabledProviders,
  findProjectRoot,
  loadConfig,
  parseConfig,
} from "../src/config.ts";
test("defaults and native TOML use the same contract", () => {
  const defaults = Bun.TOML.parse(Bun.TOML.stringify(DEFAULT_CONFIG));
  expect(parseConfig(defaults)).toEqual(parseConfig());
  expect(enabledProviders(parseConfig())).toEqual(["socket", "osv", "npm"]);
});
test("default fallback stages follow enabled adapters without rewriting explicit trees", () => {
  const config = parseConfig({ adapters: { socket: { enabled: false } } });
  expect(config.policy.tree.map((stage) => stage.adapters)).toEqual([
    ["osv"],
    ["npm"],
  ]);
  expect(
    parseConfig({
      adapters: { socket: { enabled: false }, npm: { enabled: false } },
    }).policy.tree,
  ).toEqual([
    {
      id: "primary",
      adapters: ["osv"],
      require: "all",
      on_failure: "apply_fail_mode",
    },
  ]);
});

test("reject malformed config before any worker starts", () => {
  for (const value of [
    null,
    [],
    1,
    { unknown: 1 },
    { max_workers: 65 },
    { cache_ttl_seconds: -1 },
    { global_timeout_ms: 0 },
    { fail_mode: "maybe" },
    { policy: { mode: "bad" } },
    { policy: { quorum_min: 0 } },
    { policy: { fatal_severities: ["bogus"] } },
    { policy: { warn_severities: [1] } },
    { policy: { tree: [] } },
    { policy: { tree: [{ id: "x", adapters: [] }] } },
    { adapters: { socket: { enabled: "yes" } } },
    { adapters: { osv: { batch_size: 0 } } },
    { adapters: { npm: { retries: 4 } } },
    { adapters: { socket: { other: true } } },
    { adapters: { custom: "bad" } },
    { telemetry: { enabled: true } },
    { telemetry: { endpoint: "http://collector.example" } },
    { telemetry: { endpoint: "https://collector.example/?query=bad" } },
    { telemetry: { endpoint: "https://collector.example/#bad" } },
    {
      adapters: {
        custom: [{ name: "remote", module: "https://example.com/plugin.ts" }],
      },
    },
    JSON.parse('{"__proto__":{"polluted":true}}'),
    { telemetry: { endpoint: "https://user:pass@collector.example" } },
    { telemetry: { headers: { "bad header": "x" } } },
    { telemetry: { headers: { Authorization: "x\r\ny" } } },
    { telemetry: { traces: 1 } },
    { telemetry: { other: 1 } },
  ])
    expect(() => parseConfig(value)).toThrow();
});
test("validate DAG and quorum without executing it", () => {
  const stage = (
    id: string,
    on_failure = "apply_fail_mode",
    adapters = ["socket"],
  ) => ({ id, on_failure, adapters });
  for (const value of [
    { policy: { tree: [stage("x", "fallback_to:missing")] } },
    { policy: { tree: [stage("x", "fallback_to:x")] } },
    { policy: { tree: [stage("x"), stage("y")] } },
    { policy: { tree: [stage("x"), stage("x")] } },
    { policy: { tree: [stage("x", "bad")] } },
    { policy: { tree: [stage("x", "apply_fail_mode", ["unknown"])] } },
    { policy: { mode: "quorum", quorum_min: 4 } },
    { adapters: { custom: [{ name: "socket", module: "./x.ts" }] } },
    {
      adapters: {
        custom: [
          { name: "x", module: "./x.ts" },
          { name: "x", module: "./y.ts" },
        ],
      },
    },
    {
      policy: { mode: "any" },
      adapters: {
        socket: { enabled: false },
        osv: { enabled: false },
        npm: { enabled: false },
      },
    },
  ])
    expect(() => parseConfig(value)).toThrow();
  expect(
    parseConfig({ policy: { tree: [{ id: "only", adapters: ["socket"] }] } })
      .policy.tree[0]?.require,
  ).toBe("all");
});
test("merge package, TOML and environment then resolve workspace roots", async () => {
  const root = await mkdtemp(join(tmpdir(), "revet-config-"));
  try {
    await mkdir(join(root, "apps", "member"), { recursive: true });
    await mkdir(join(root, "foreign"), { recursive: true });
    await Bun.write(
      join(root, "package.json"),
      JSON.stringify({
        name: "fixture",
        workspaces: ["apps/*"],
        revetScanner: {
          fail_mode: "closed",
          max_workers: 1,
          adapters: { custom: [{ name: "x", module: "./plugin.ts" }] },
        },
      }),
    );
    await Bun.write(
      join(root, "apps", "member", "package.json"),
      JSON.stringify({ name: "member" }),
    );
    await Bun.write(
      join(root, "foreign", "package.json"),
      JSON.stringify({ name: "foreign" }),
    );
    await Bun.write(
      join(root, "revet-scanner.toml"),
      'max_workers = 2\n[policy]\nmode = "any"\n',
    );
    const config = await loadConfig(root, {
      REVET_SCANNER_MAX_WORKERS: "3",
      REVET_SCANNER_GLOBAL_TIMEOUT_MS: "4000",
      REVET_SCANNER_FAIL_MODE: "open",
      REVET_SCANNER_CACHE_TTL_SECONDS: "0",
    });
    expect(config).toMatchObject({
      max_workers: 3,
      global_timeout_ms: 4000,
      fail_mode: "open",
      cache_ttl_seconds: 0,
    });
    expect(config.adapters.custom[0]?.module).toBe(join(root, "plugin.ts"));
    expect(await findProjectRoot(join(root, "apps", "member"))).toBe(root);
    expect(await findProjectRoot(join(root, "foreign"))).toBe(
      join(root, "foreign"),
    );
    expect(await loadConfig(join(root, "foreign"), {})).toEqual(parseConfig());
    await expect(
      loadConfig(root, { REVET_SCANNER_UNKNOWN: "yes" }),
    ).rejects.toThrow("Unknown environment");
    await expect(
      loadConfig(root, { REVET_SCANNER_MAX_WORKERS: "no" }),
    ).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("per-kind secret/code scanning sections default to betterleaks and opengrep", () => {
  const config = parseConfig();
  expect(config.secret_scanning.policy.tree.map((s) => s.adapters)).toEqual([
    ["betterleaks"],
  ]);
  expect(config.code_scanning.policy.tree.map((s) => s.adapters)).toEqual([
    ["opengrep"],
  ]);
  expect(config.secret_scanning.adapters.betterleaks.enabled).toBe(true);
  expect(config.code_scanning.adapters.opengrep.enabled).toBe(true);
  expect(config.secret_scanning.adapters.custom).toEqual([]);
  expect(config.code_scanning.adapters.custom).toEqual([]);
});

test("per-kind sections parse custom adapters as arrays of tables", () => {
  const config = parseConfig({
    secret_scanning: {
      adapters: {
        custom: [
          {
            name: "my-secret-adapter",
            module: "./tools/secret-adapter.ts",
            options: { mode: "strict" },
          },
        ],
      },
    },
  });
  expect(config.secret_scanning.adapters.custom).toHaveLength(1);
  expect(config.secret_scanning.adapters.custom[0]?.name).toBe(
    "my-secret-adapter",
  );
  expect(config.secret_scanning.adapters.custom[0]?.options).toEqual({
    mode: "strict",
  });
});

test("per-kind sections reject invalid stages, duplicates and unknown keys", () => {
  expect(() =>
    parseConfig({
      secret_scanning: { policy: { tree: [{ id: "x", adapters: ["nope"] }] } },
    }),
  ).toThrow();
  expect(() =>
    parseConfig({
      code_scanning: {
        adapters: {
          custom: [
            { name: "a", module: "./a.ts" },
            { name: "a", module: "./b.ts" },
          ],
        },
      },
    }),
  ).toThrow();
  expect(() =>
    parseConfig({
      secret_scanning: { adapters: { betterleaks: { other: true } } },
    }),
  ).toThrow();
  expect(() => parseConfig({ secret_scanning: { unknown: true } })).toThrow();
});

test("per-kind default tree rebuilds from enabled adapters when default is disabled", () => {
  const secrets = parseConfig({
    secret_scanning: {
      adapters: {
        betterleaks: { enabled: false },
        kingfisher: { enabled: true },
      },
    },
  });
  expect(secrets.secret_scanning.policy.tree).toEqual([
    {
      id: "primary",
      adapters: ["kingfisher"],
      require: "all",
      on_failure: "apply_fail_mode",
    },
  ]);
  const code = parseConfig({
    code_scanning: {
      adapters: { opengrep: { enabled: false }, semgrep: { enabled: true } },
    },
  });
  expect(code.code_scanning.policy.tree.map((s) => s.adapters)).toEqual([
    ["semgrep"],
  ]);
  // Multiple alternatives mirror the dependency shape: first primary, rest secondary.
  const multi = parseConfig({
    code_scanning: {
      adapters: {
        opengrep: { enabled: false },
        semgrep: { enabled: true },
        bearer: { enabled: true },
      },
    },
  });
  expect(multi.code_scanning.policy.tree).toEqual([
    {
      id: "primary",
      adapters: ["semgrep"],
      require: "all",
      on_failure: "fallback_to:secondary",
    },
    {
      id: "secondary",
      adapters: ["bearer"],
      require: "any",
      on_failure: "apply_fail_mode",
    },
  ]);
  // Default still enabled: default tree is unchanged.
  expect(
    parseConfig({
      code_scanning: { adapters: { semgrep: { enabled: true } } },
    }).code_scanning.policy.tree.map((s) => s.adapters),
  ).toEqual([["opengrep"]]);
});

test("non-fallback-tree modes load without validating the unused tree", () => {
  // #44 + #50 interplay: mode=any, default disabled, alternative enabled.
  const config = parseConfig({
    code_scanning: {
      policy: { mode: "any" },
      adapters: { opengrep: { enabled: false }, semgrep: { enabled: true } },
    },
  });
  expect(config.code_scanning.policy.mode).toBe("any");
  expect(config.code_scanning.policy.tree.map((s) => s.adapters)).toEqual([
    ["semgrep"],
  ]);
  // Explicit tree referencing a disabled adapter is unused in mode=any.
  const explicit = parseConfig({
    secret_scanning: {
      policy: {
        mode: "any",
        tree: [{ id: "primary", adapters: ["betterleaks"] }],
      },
      adapters: {
        betterleaks: { enabled: false },
        trufflehog: { enabled: true },
      },
    },
  });
  expect(explicit.secret_scanning.policy.tree[0]?.adapters).toEqual([
    "betterleaks",
  ]);
});

test("per-kind fallback-tree rejects unreachable stages", () => {
  const tree = [
    { id: "primary", adapters: ["betterleaks"], on_failure: "apply_fail_mode" },
    { id: "orphan", adapters: ["betterleaks"], on_failure: "apply_fail_mode" },
  ];
  expect(() => parseConfig({ secret_scanning: { policy: { tree } } })).toThrow(
    "Unreachable policy stage",
  );
  expect(() =>
    parseConfig({
      code_scanning: {
        policy: {
          tree: tree.map((s) => ({ ...s, adapters: ["opengrep"] })),
        },
      },
    }),
  ).toThrow("Unreachable policy stage");
});

test("explicit per-kind tree is respected and still validated in fallback-tree mode", () => {
  const config = parseConfig({
    code_scanning: {
      policy: {
        tree: [
          {
            id: "only",
            adapters: ["semgrep"],
            require: "any",
            on_failure: "apply_fail_mode",
          },
        ],
      },
      adapters: { opengrep: { enabled: false }, semgrep: { enabled: true } },
    },
  });
  expect(config.code_scanning.policy.tree).toEqual([
    {
      id: "only",
      adapters: ["semgrep"],
      require: "any",
      on_failure: "apply_fail_mode",
    },
  ]);
  // Explicit tree identical to the default shape must not be rebuilt.
  expect(() =>
    parseConfig({
      secret_scanning: {
        policy: {
          tree: [
            {
              id: "primary",
              adapters: ["betterleaks"],
              require: "all",
              on_failure: "apply_fail_mode",
            },
          ],
        },
        adapters: {
          betterleaks: { enabled: false },
          kingfisher: { enabled: true },
        },
      },
    }),
  ).toThrow("Stage references a missing or disabled adapter");
});

test("per-kind sections resolve custom module paths against the project root", async () => {
  const root = await mkdtemp(join(tmpdir(), "revet-kind-"));
  try {
    await Bun.write(
      join(root, "revet-scanner.toml"),
      [
        "[secret_scanning]",
        "policy = { mode = 'fallback-tree', tree = [{ id = 'primary', adapters = ['betterleaks'], require = 'all', on_failure = 'apply_fail_mode' }] }",
        "[[secret_scanning.adapters.custom]]",
        "name = 'my-adapter'",
        "module = './tools/adapter.ts'",
      ].join("\n"),
    );
    const config = await loadConfig(root);
    expect(config.secret_scanning.adapters.custom[0]?.module).toBe(
      join(root, "tools/adapter.ts"),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Bun audit is opt-in and can be the only dependency provider", () => {
  const config = parseConfig({
    adapters: {
      socket: { enabled: false },
      osv: { enabled: false },
      npm: { enabled: false },
      "bun-audit": { enabled: true },
    },
  });
  expect(enabledProviders(config)).toEqual(["bun-audit"]);
  expect(config.policy.tree[0]?.adapters).toEqual(["bun-audit"]);
});
