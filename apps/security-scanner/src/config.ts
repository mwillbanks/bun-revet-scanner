import { availableParallelism } from "node:os";
import { dirname, relative, resolve } from "node:path";
import { SEVERITIES, type Severity } from "./adapter.ts";

export interface ProviderConfig {
  enabled: boolean;
  timeout_ms: number;
  batch_size: number;
  retries: number;
  secret_key?: string;
}
export interface CustomProviderConfig extends ProviderConfig {
  name: string;
  module: string;
  options: Record<string, unknown>;
}
export interface Stage {
  id: string;
  adapters: string[];
  require: "all" | "any";
  on_failure: string;
}
export interface PolicyConfig {
  mode: "fallback-tree" | "quorum" | "all-required" | "any";
  quorum_min: number;
  fatal_severities: Severity[];
  warn_severities: Severity[];
  tree: Stage[];
}
export interface DependencyIgnore {
  package: string;
  id?: string;
  version?: string;
  reason: string;
}
export interface FindingIgnore {
  rule_id?: string;
  match_key?: string;
  path?: string;
  reason: string;
}
export interface SecretScanningConfig {
  policy: PolicyConfig;
  exclude_paths: string[];
  ignores: FindingIgnore[];
  adapters: {
    betterleaks: ProviderConfig;
    kingfisher: ProviderConfig;
    trufflehog: ProviderConfig;
    custom: CustomProviderConfig[];
  };
}
export interface CodeScanningConfig {
  policy: PolicyConfig;
  exclude_paths: string[];
  ignores: FindingIgnore[];
  adapters: {
    opengrep: ProviderConfig;
    semgrep: ProviderConfig;
    bearer: ProviderConfig;
    "codex-security": ProviderConfig;
    custom: CustomProviderConfig[];
  };
}
export type KindScanningConfig = SecretScanningConfig | CodeScanningConfig;
export const SECRET_SCAN_ADAPTERS = [
  "betterleaks",
  "kingfisher",
  "trufflehog",
] as const;
export const CODE_SCAN_ADAPTERS = [
  "opengrep",
  "semgrep",
  "bearer",
  "codex-security",
] as const;
export interface ScannerConfig {
  fail_mode: "open" | "closed";
  global_timeout_ms: number;
  verification_timeout_ms: number;
  verification_workers: number;
  cache_ttl_seconds: number;
  max_workers: number;
  dependency_ignores: DependencyIgnore[];
  policy: {
    mode: "fallback-tree" | "quorum" | "all-required" | "any";
    quorum_min: number;
    fatal_severities: Severity[];
    warn_severities: Severity[];
    tree: Stage[];
  };
  adapters: {
    socket: ProviderConfig;
    osv: ProviderConfig;
    npm: ProviderConfig;
    "bun-audit": ProviderConfig;
    custom: CustomProviderConfig[];
  };
  telemetry: {
    enabled: boolean;
    endpoint?: string;
    traces: boolean;
    logs: boolean;
    errors: boolean;
    headers: Record<string, string>;
  };
  secret_scanning: SecretScanningConfig;
  code_scanning: CodeScanningConfig;
}
export const SECRET_SERVICE = "bun-revet-scanner";
export const BUILTIN_PROVIDERS = ["socket", "osv", "npm", "bun-audit"] as const;

// Provider and global deadlines cap at ten minutes: enough for a
// ~1000-package lockfile scan, bounded enough to fail a stuck run.
export const MAX_TIMEOUT_MS = 600000;
export const MAX_WORKERS = 64;
export const MAX_VERIFICATION_WORKERS = 128;
// Worker defaults track host parallelism instead of fixed counts. The
// validation maxima still cap the defaults (and explicit settings) so a
// many-core host cannot exceed the documented pool limits.
export function resolveDefaultWorkers(
  parallelism: number = availableParallelism(),
  cap: number = MAX_VERIFICATION_WORKERS,
): number {
  const value = Math.trunc(parallelism);
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.min(value, cap);
}
export const DEFAULT_CONFIG: ScannerConfig = {
  fail_mode: "open",
  global_timeout_ms: 5000,
  verification_timeout_ms: 60000,
  verification_workers: resolveDefaultWorkers(),
  cache_ttl_seconds: 21600,
  max_workers: resolveDefaultWorkers(availableParallelism(), MAX_WORKERS),
  dependency_ignores: [],
  policy: {
    mode: "fallback-tree",
    quorum_min: 2,
    fatal_severities: ["malware", "critical"],
    warn_severities: ["high", "medium", "unknown"],
    tree: [
      {
        id: "primary",
        adapters: ["socket"],
        require: "all",
        on_failure: "fallback_to:secondary",
      },
      {
        id: "secondary",
        adapters: ["osv", "npm"],
        require: "any",
        on_failure: "apply_fail_mode",
      },
    ],
  },
  adapters: {
    socket: { enabled: true, timeout_ms: 2500, batch_size: 50, retries: 1 },
    osv: { enabled: true, timeout_ms: 3000, batch_size: 100, retries: 0 },
    npm: { enabled: true, timeout_ms: 3000, batch_size: 100, retries: 0 },
    "bun-audit": {
      enabled: false,
      timeout_ms: 3000,
      batch_size: 100,
      retries: 0,
    },
    custom: [],
  },
  telemetry: {
    enabled: false,
    traces: true,
    logs: true,
    errors: true,
    headers: {},
  },
  secret_scanning: {
    exclude_paths: [],
    ignores: [],
    policy: {
      mode: "fallback-tree",
      quorum_min: 1,
      fatal_severities: ["malware", "critical", "high"],
      warn_severities: ["medium", "low"],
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
      betterleaks: {
        enabled: true,
        timeout_ms: 10000,
        batch_size: 100,
        retries: 0,
      },
      kingfisher: {
        enabled: false,
        timeout_ms: 10000,
        batch_size: 100,
        retries: 0,
      },
      trufflehog: {
        enabled: false,
        timeout_ms: 10000,
        batch_size: 100,
        retries: 0,
      },
      custom: [],
    },
  },
  code_scanning: {
    exclude_paths: [],
    ignores: [],
    policy: {
      mode: "fallback-tree",
      quorum_min: 1,
      fatal_severities: ["malware", "critical", "high"],
      warn_severities: ["medium", "low"],
      tree: [
        {
          id: "primary",
          adapters: ["opengrep"],
          require: "all",
          on_failure: "apply_fail_mode",
        },
      ],
    },
    adapters: {
      opengrep: {
        enabled: true,
        timeout_ms: 30000,
        batch_size: 100,
        retries: 0,
      },
      semgrep: {
        enabled: false,
        timeout_ms: 60000,
        batch_size: 100,
        retries: 0,
      },
      bearer: {
        enabled: false,
        timeout_ms: 120000,
        batch_size: 100,
        retries: 0,
      },
      "codex-security": {
        enabled: false,
        timeout_ms: 600000,
        batch_size: 100,
        retries: 0,
      },
      custom: [],
    },
  },
};
function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`Invalid ${label}: expected table`);
  return value as Record<string, unknown>;
}
function keys(
  value: Record<string, unknown>,
  allowed: string[],
  label: string,
): void {
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      throw new Error(`Unknown ${label} setting: ${key}`);
}
function merge(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (["__proto__", "prototype", "constructor"].includes(key))
      throw new Error("Unsafe configuration key");
    const previous = result[key];
    result[key] =
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      previous &&
      typeof previous === "object" &&
      !Array.isArray(previous)
        ? merge(
            previous as Record<string, unknown>,
            value as Record<string, unknown>,
          )
        : value;
  }
  return result;
}
function integer(
  value: unknown,
  min: number,
  max: number,
  label: string,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  )
    throw new Error(`Invalid ${label}`);
  return value;
}
function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`Invalid ${label}`);
  return value;
}
function text(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`Invalid ${label}`);
  return value;
}
function choice<T extends string>(
  value: unknown,
  choices: readonly T[],
  label: string,
): T {
  if (typeof value !== "string" || !choices.includes(value as T))
    throw new Error(`Invalid ${label}`);
  return value as T;
}
function stringArray(value: unknown, label: string): string[] {
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== "string" || !item)
  )
    throw new Error(`Invalid ${label}`);
  return [...new Set(value as string[])];
}
function parseDependencyIgnores(value: unknown): DependencyIgnore[] {
  if (value === undefined) return [];
  if (!Array.isArray(value))
    throw new Error("Invalid dependency_ignores: expected array of tables");
  return value.map((entry) => {
    const item = object(entry, "dependency_ignores entry");
    keys(
      item,
      ["package", "id", "version", "reason"],
      "dependency_ignores entry",
    );
    const ignore: DependencyIgnore = {
      package: text(item.package, "dependency_ignores.package"),
      reason: text(item.reason, "dependency_ignores.reason"),
    };
    if (item.id !== undefined)
      ignore.id = text(item.id, "dependency_ignores.id");
    if (item.version !== undefined)
      ignore.version = text(item.version, "dependency_ignores.version");
    return ignore;
  });
}
function parseFindingIgnores(value: unknown, label: string): FindingIgnore[] {
  if (value === undefined) return [];
  if (!Array.isArray(value))
    throw new Error(`Invalid ${label}.ignores: expected array of tables`);
  return value.map((entry) => {
    const item = object(entry, `${label}.ignores entry`);
    keys(
      item,
      ["rule_id", "path", "reason", "match_key"],
      `${label}.ignores entry`,
    );
    const ignore: FindingIgnore = {
      reason: text(item.reason, `${label}.ignores.reason`),
    };
    if (item.rule_id !== undefined)
      ignore.rule_id = text(item.rule_id, `${label}.ignores.rule_id`);
    if (item.path !== undefined)
      ignore.path = text(item.path, `${label}.ignores.path`);
    if (item.match_key !== undefined) {
      const key = text(item.match_key, `${label}.ignores.match_key`);
      if (
        label !== "secret_scanning" ||
        !ignore.rule_id ||
        !ignore.path ||
        !/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(key)
      )
        throw new Error(
          "Invalid match_key: use a literal secret field name with rule_id and path",
        );
      ignore.match_key = key;
    }
    if (ignore.rule_id === undefined && ignore.path === undefined)
      throw new Error(`Invalid ${label}.ignores: rule_id or path is required`);
    return ignore;
  });
}
function parseExcludePaths(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  return stringArray(value, `${label}.exclude_paths`).map((pattern) =>
    text(pattern, `${label}.exclude_paths`),
  );
}
function provider(
  value: unknown,
  {
    custom = false,
    maxTimeoutMs = MAX_TIMEOUT_MS,
    allowSecretKey = true,
  }: { custom?: boolean; maxTimeoutMs?: number; allowSecretKey?: boolean } = {},
): ProviderConfig {
  const raw = object(value, "adapter");
  keys(
    raw,
    [
      "enabled",
      "timeout_ms",
      "batch_size",
      "retries",
      ...(allowSecretKey ? ["secret_key"] : []),
      ...(custom ? ["name", "module", "options"] : []),
    ],
    "adapter",
  );
  const result: ProviderConfig = {
    enabled: boolean(raw.enabled, "adapter.enabled"),
    timeout_ms: integer(raw.timeout_ms, 1, maxTimeoutMs, "adapter.timeout_ms"),
    batch_size: integer(raw.batch_size, 1, 1000, "adapter.batch_size"),
    retries: integer(raw.retries, 0, 3, "adapter.retries"),
  };
  if (allowSecretKey && raw.secret_key !== undefined)
    result.secret_key = text(raw.secret_key, "adapter.secret_key");
  return result;
}
const KIND_PROVIDER = {
  maxTimeoutMs: MAX_TIMEOUT_MS,
  allowSecretKey: false,
} as const;
type ProviderOpts = NonNullable<Parameters<typeof provider>[1]>;
function customAdapter(
  entry: unknown,
  prefix: string,
  opts: ProviderOpts,
): CustomProviderConfig {
  const s = object(entry, `${prefix} adapter`);
  const module = text(s.module, `${prefix}.module`);
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(module) &&
    !module.startsWith("/") &&
    !/^[A-Za-z]:[\\/]/.test(module)
  )
    throw new Error(
      "Custom adapters require trusted local paths or npm imports",
    );
  return {
    ...provider(
      { enabled: false, timeout_ms: 2000, batch_size: 100, retries: 0, ...s },
      opts,
    ),
    name: text(s.name, `${prefix}.name`),
    module,
    options: object(s.options ?? {}, `${prefix}.options`),
  };
}
function validateTree(stages: Stage[], names: string[]): void {
  if (new Set(stages.map((stage) => stage.id)).size !== stages.length)
    throw new Error("Duplicate stage id");
  for (const stage of stages) {
    if (stage.adapters.some((name) => !names.includes(name)))
      throw new Error("Stage references a missing or disabled adapter");
    if (
      stage.on_failure !== "apply_fail_mode" &&
      !stage.on_failure.startsWith("fallback_to:")
    )
      throw new Error("Invalid stage failure action");
  }
  const visited = new Set<string>();
  let stage: Stage | undefined = stages[0];
  while (stage) {
    if (visited.has(stage.id)) throw new Error("Policy cycle");
    visited.add(stage.id);
    if (stage.on_failure === "apply_fail_mode") break;
    const next = stage.on_failure.slice("fallback_to:".length);
    stage = stages.find((item) => item.id === next);
    if (!stage) throw new Error("Missing fallback stage");
  }
  if (visited.size !== stages.length)
    throw new Error("Unreachable policy stage");
}

function parseKindScanning(
  provided: unknown,
  kind: "secrets",
  hasExplicitTree?: boolean,
): SecretScanningConfig;
function parseKindScanning(
  provided: unknown,
  kind: "code",
  hasExplicitTree?: boolean,
): CodeScanningConfig;
function parseKindScanning(
  provided: unknown,
  kind: "secrets" | "code",
  hasExplicitTree = false,
): KindScanningConfig {
  const defaults =
    kind === "secrets"
      ? DEFAULT_CONFIG.secret_scanning
      : DEFAULT_CONFIG.code_scanning;
  const allowedAdapters =
    kind === "secrets" ? SECRET_SCAN_ADAPTERS : CODE_SCAN_ADAPTERS;
  const label = kind === "secrets" ? "secret_scanning" : "code_scanning";
  const merged = merge(
    defaults as unknown as Record<string, unknown>,
    object(provided ?? {}, label),
  );
  keys(merged, ["policy", "adapters", "exclude_paths", "ignores"], label);

  const p = object(merged.policy, `${label}.policy`);
  keys(
    p,
    ["mode", "quorum_min", "fatal_severities", "warn_severities", "tree"],
    `${label}.policy`,
  );
  const severity = (value: unknown, item: string): Severity[] =>
    stringArray(value, item).map((name) => choice(name, SEVERITIES, item));
  if (!Array.isArray(p.tree) || !p.tree.length)
    throw new Error(`Invalid ${label}.policy.tree`);
  const tree = p.tree.map((entry: unknown): Stage => {
    const s = object(entry, `${label}.stage`);
    keys(s, ["id", "adapters", "require", "on_failure"], `${label}.stage`);
    const adapters = stringArray(s.adapters, `${label}.stage.adapters`);
    if (!adapters.length) throw new Error(`Empty ${label} stage adapters`);
    return {
      id: text(s.id, `${label}.stage.id`),
      adapters,
      require: choice(
        s.require ?? "all",
        ["all", "any"],
        `${label}.stage.require`,
      ),
      on_failure: text(
        s.on_failure ?? "apply_fail_mode",
        `${label}.stage.on_failure`,
      ),
    };
  });

  const a = object(merged.adapters, `${label}.adapters`);
  keys(a, [...allowedAdapters, "custom"], `${label}.adapters`);
  const adapters: Record<string, ProviderConfig> = {};
  for (const name of allowedAdapters) {
    adapters[name] = provider(
      a[name] ?? defaults.adapters[name as never],
      KIND_PROVIDER,
    );
  }
  if (!Array.isArray(a.custom))
    throw new Error(`Invalid ${label}.adapters.custom`);
  const custom = a.custom.map((entry: unknown) =>
    customAdapter(entry, `${label}.custom`, {
      ...KIND_PROVIDER,
      custom: true,
    }),
  );
  const policy: PolicyConfig = {
    mode: choice(
      p.mode,
      ["fallback-tree", "quorum", "all-required", "any"],
      `${label}.policy.mode`,
    ),
    quorum_min: integer(p.quorum_min, 1, 100, `${label}.policy.quorum_min`),
    fatal_severities: severity(p.fatal_severities, `${label}.fatal_severities`),
    warn_severities: severity(p.warn_severities, `${label}.warn_severities`),
    tree,
  };
  const kindConfig = {
    policy,
    exclude_paths: parseExcludePaths(merged.exclude_paths, label),
    ignores: parseFindingIgnores(merged.ignores, label),
    adapters: { ...adapters, custom },
  };
  const names = [
    ...allowedAdapters
      .filter((name) => adapters[name]?.enabled)
      .map((name) => name),
    ...custom.filter((item) => item.enabled).map((item) => item.name),
  ];
  const customNames = custom.map((item) => item.name);
  if (
    customNames.some((name) =>
      (allowedAdapters as readonly string[]).includes(name),
    ) ||
    new Set(customNames).size !== customNames.length
  )
    throw new Error("Duplicate adapter name");
  if (!names.length) throw new Error("Enable at least one adapter");
  // Mirror the dependency default-tree rebuild: without an explicit tree,
  // a disabled default adapter would leave the default tree referencing a
  // disabled adapter, so rebuild it from the enabled adapters (first as
  // primary, the rest as a fallback secondary).
  if (!hasExplicitTree && !adapters[allowedAdapters[0]!]?.enabled) {
    const [first, ...rest] = names;
    const defaultStage = defaults.policy.tree[0]!;
    policy.tree = rest.length
      ? [
          {
            ...defaultStage,
            adapters: [first!],
            on_failure: "fallback_to:secondary",
          },
          {
            id: "secondary",
            adapters: rest,
            require: "any",
            on_failure: "apply_fail_mode",
          },
        ]
      : [
          {
            ...defaultStage,
            adapters: [first!],
            on_failure: "apply_fail_mode",
          },
        ];
  }
  if (policy.mode === "quorum" && policy.quorum_min > names.length)
    throw new Error("Impossible quorum");
  if (policy.mode !== "fallback-tree") {
    // The tree is unused outside fallback-tree mode (scanCode runs the
    // enabled adapters directly), so do not validate its stage references.
    return kindConfig as KindScanningConfig;
  }
  validateTree(policy.tree, names);
  return kindConfig as KindScanningConfig;
}

export function codeScanningConfig(
  config: ScannerConfig,
  kind: "secrets" | "code",
): KindScanningConfig {
  return kind === "secrets" ? config.secret_scanning : config.code_scanning;
}

export function enabledCodeAdapters(
  config: ScannerConfig,
  kind: "secrets" | "code",
): string[] {
  const kindConfig = codeScanningConfig(config, kind);
  const names: string[] = [];
  for (const [name, adapter] of Object.entries(kindConfig.adapters)) {
    if (name === "custom") {
      for (const item of adapter as CustomProviderConfig[])
        if (item.enabled) names.push(item.name);
      continue;
    }
    if ((adapter as ProviderConfig).enabled) names.push(name);
  }
  return names;
}

function hasExplicitKindTree(section: unknown): boolean {
  if (!section || typeof section !== "object" || Array.isArray(section))
    return false;
  const policy = (section as Record<string, unknown>).policy;
  return (
    !!policy &&
    typeof policy === "object" &&
    !Array.isArray(policy) &&
    Object.hasOwn(policy, "tree")
  );
}
export function parseConfig(input: unknown = {}): ScannerConfig {
  const provided = object(input, "configuration");
  const raw = merge(
    DEFAULT_CONFIG as unknown as Record<string, unknown>,
    provided,
  );
  keys(
    raw,
    [
      "fail_mode",
      "global_timeout_ms",
      "verification_timeout_ms",
      "verification_workers",
      "cache_ttl_seconds",
      "max_workers",
      "dependency_ignores",
      "policy",
      "adapters",
      "telemetry",
      "secret_scanning",
      "code_scanning",
    ],
    "configuration",
  );
  const p = object(raw.policy, "policy");
  keys(
    p,
    ["mode", "quorum_min", "fatal_severities", "warn_severities", "tree"],
    "policy",
  );
  const a = object(raw.adapters, "adapters");
  keys(a, ["socket", "osv", "npm", "bun-audit", "custom"], "adapters");
  const t = object(raw.telemetry, "telemetry");
  keys(
    t,
    ["enabled", "endpoint", "traces", "logs", "errors", "headers"],
    "telemetry",
  );
  const severity = (value: unknown, label: string): Severity[] =>
    stringArray(value, label).map((item) => choice(item, SEVERITIES, label));
  if (!Array.isArray(p.tree) || !p.tree.length)
    throw new Error("Invalid policy.tree");
  const tree = p.tree.map((entry: unknown): Stage => {
    const s = object(entry, "stage");
    keys(s, ["id", "adapters", "require", "on_failure"], "stage");
    const adapters = stringArray(s.adapters, "stage.adapters");
    if (!adapters.length) throw new Error("Empty stage adapters");
    return {
      id: text(s.id, "stage.id"),
      adapters,
      require: choice(s.require ?? "all", ["all", "any"], "stage.require"),
      on_failure: text(s.on_failure ?? "apply_fail_mode", "stage.on_failure"),
    };
  });
  if (!Array.isArray(a.custom)) throw new Error("Invalid adapters.custom");
  const custom = a.custom.map((entry: unknown) =>
    customAdapter(entry, "custom", { custom: true }),
  );
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(
    object(t.headers, "telemetry.headers"),
  )) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name))
      throw new Error("Invalid telemetry header");
    const header = text(value, "telemetry header");
    if (/[\r\n]/.test(header)) throw new Error("Invalid telemetry header");
    headers[name] = header;
  }
  const config: ScannerConfig = {
    fail_mode: choice(raw.fail_mode, ["open", "closed"], "fail_mode"),
    global_timeout_ms: integer(
      raw.global_timeout_ms,
      1,
      MAX_TIMEOUT_MS,
      "global_timeout_ms",
    ),
    verification_timeout_ms: integer(
      raw.verification_timeout_ms,
      1,
      MAX_TIMEOUT_MS,
      "verification_timeout_ms",
    ),
    verification_workers: integer(
      raw.verification_workers,
      1,
      MAX_VERIFICATION_WORKERS,
      "verification_workers",
    ),
    cache_ttl_seconds: integer(
      raw.cache_ttl_seconds,
      0,
      86400,
      "cache_ttl_seconds",
    ),
    max_workers: integer(raw.max_workers, 1, MAX_WORKERS, "max_workers"),
    dependency_ignores: parseDependencyIgnores(raw.dependency_ignores),
    policy: {
      mode: choice(
        p.mode,
        ["fallback-tree", "quorum", "all-required", "any"],
        "policy.mode",
      ),
      quorum_min: integer(p.quorum_min, 1, 100, "policy.quorum_min"),
      fatal_severities: severity(p.fatal_severities, "fatal_severities"),
      warn_severities: severity(p.warn_severities, "warn_severities"),
      tree,
    },
    adapters: {
      socket: provider(a.socket),
      osv: provider(a.osv),
      npm: provider(a.npm),
      "bun-audit": provider(a["bun-audit"]),
      custom,
    },
    telemetry: {
      enabled: boolean(t.enabled, "telemetry.enabled"),
      traces: boolean(t.traces, "telemetry.traces"),
      logs: boolean(t.logs, "telemetry.logs"),
      errors: boolean(t.errors, "telemetry.errors"),
      headers,
    },
    secret_scanning: parseKindScanning(
      raw.secret_scanning,
      "secrets",
      hasExplicitKindTree(provided.secret_scanning),
    ),
    code_scanning: parseKindScanning(
      raw.code_scanning,
      "code",
      hasExplicitKindTree(provided.code_scanning),
    ),
  };
  if (t.endpoint !== undefined) {
    const endpoint = new URL(text(t.endpoint, "telemetry.endpoint"));
    if (
      endpoint.protocol !== "https:" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    )
      throw new Error(
        "Telemetry requires an HTTPS endpoint without credentials",
      );
    config.telemetry.endpoint = endpoint.href;
  }
  if (config.telemetry.enabled && !config.telemetry.endpoint)
    throw new Error("Telemetry requires an explicit endpoint");
  if (
    config.policy.mode === "fallback-tree" &&
    !Object.hasOwn(object(provided.policy ?? {}, "policy"), "tree")
  ) {
    const [first, ...rest] = BUILTIN_PROVIDERS.filter(
      (name) => config.adapters[name].enabled,
    );
    if (first) {
      config.policy.tree = rest.length
        ? [
            { ...DEFAULT_CONFIG.policy.tree[0]!, adapters: [first] },
            { ...DEFAULT_CONFIG.policy.tree[1]!, adapters: rest },
          ]
        : [
            {
              ...DEFAULT_CONFIG.policy.tree[0]!,
              adapters: [first],
              on_failure: "apply_fail_mode",
            },
          ];
    }
  }
  validatePolicy(config);
  return config;
}
// Bun audit queries the npm advisory source, not an independent quorum vote.
export function sourceCount(names: string[]): number {
  return new Set(names.map((name) => (name === "bun-audit" ? "npm" : name)))
    .size;
}
export function enabledProviders(config: ScannerConfig): string[] {
  return [
    ...BUILTIN_PROVIDERS.filter((name) => config.adapters[name].enabled),
    ...config.adapters.custom
      .filter((item) => item.enabled)
      .map((item) => item.name),
  ];
}
export function validatePolicy(config: ScannerConfig): void {
  const names = enabledProviders(config);
  const customNames = config.adapters.custom.map((item) => item.name);
  if (
    customNames.some((name) =>
      ["socket", "osv", "npm", "bun-audit"].includes(name),
    ) ||
    new Set(customNames).size !== customNames.length
  )
    throw new Error("Duplicate adapter name");
  if (!names.length) throw new Error("Enable at least one adapter");
  if (
    config.policy.mode === "quorum" &&
    config.policy.quorum_min > sourceCount(names)
  )
    throw new Error("Impossible quorum");
  if (config.policy.mode !== "fallback-tree") return;
  validateTree(config.policy.tree, names);
}
async function optionalFile(path: string): Promise<string | undefined> {
  try {
    return await Bun.file(path).text();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("Unable to read scanner configuration");
  }
}
export async function findProjectRoot(start = process.cwd()): Promise<string> {
  let directory = resolve(start);
  let nearest: string | undefined;
  while (true) {
    const manifest = await optionalFile(resolve(directory, "package.json"));
    if (manifest !== undefined) {
      if (!nearest) nearest = directory;
      const pkg = object(JSON.parse(manifest), "package.json");
      const workspaces = Array.isArray(pkg.workspaces)
        ? pkg.workspaces
        : pkg.workspaces && typeof pkg.workspaces === "object"
          ? (pkg.workspaces as { packages?: unknown }).packages
          : undefined;
      if (
        nearest !== directory &&
        Array.isArray(workspaces) &&
        workspaces.some(
          (pattern) =>
            typeof pattern === "string" &&
            new Bun.Glob(pattern).match(
              relative(directory, nearest!).replaceAll("\\", "/"),
            ),
        )
      )
        return directory;
    }
    const parent = dirname(directory);
    if (parent === directory) return nearest ?? resolve(start);
    directory = parent;
  }
}
export async function loadConfig(
  root = process.cwd(),
  env: Record<string, string | undefined> = process.env,
  candidateToml?: string,
): Promise<ScannerConfig> {
  const manifest = await optionalFile(resolve(root, "package.json"));
  const pkg = manifest ? object(JSON.parse(manifest), "package.json") : {};
  const toml =
    candidateToml ?? (await optionalFile(resolve(root, "revet-scanner.toml")));
  const base = merge(
    object(pkg.revetScanner ?? {}, "revetScanner"),
    toml ? object(Bun.TOML.parse(toml), "revet-scanner.toml") : {},
  );
  const overrides: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith("REVET_SCANNER_") || value === undefined) continue;
    const field = name.slice("REVET_SCANNER_".length).toLowerCase();
    if (field === "fail_mode") overrides[field] = value;
    else if (
      [
        "global_timeout_ms",
        "verification_timeout_ms",
        "verification_workers",
        "cache_ttl_seconds",
        "max_workers",
      ].includes(field)
    )
      overrides[field] = Number(value);
    else throw new Error(`Unknown environment override: ${name}`);
  }
  const config = parseConfig(merge(base, overrides));
  const resolveCustom = (custom: CustomProviderConfig) => {
    if (custom.module.startsWith("."))
      custom.module = resolve(root, custom.module);
  };
  for (const custom of config.adapters.custom) resolveCustom(custom);
  for (const custom of config.secret_scanning.adapters.custom)
    resolveCustom(custom);
  for (const custom of config.code_scanning.adapters.custom)
    resolveCustom(custom);
  return config;
}
