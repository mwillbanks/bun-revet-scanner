import { describe, expect, spyOn, test } from "bun:test";
import type {
  BatchResult,
  Finding,
  PackageInput,
  WorkerRequest,
} from "../src/adapter.ts";
import type { ScanCache } from "../src/cache.ts";
import { parseConfig } from "../src/config.ts";
import {
  deduplicateFindings,
  findingsToAdvisories,
  isPublicNpmPackage,
  scanPackages,
  type Clock,
} from "../src/coordinator.ts";
import type { BatchRunner } from "../src/runner.ts";
import * as transport from "../src/transport.ts";
const pkg = {
  name: "is-number",
  version: "7.0.0",
  tarball: "https://registry.npmjs.org/is-number/-/is-number-7.0.0.tgz",
};
const finding = (
  id = "MAL-1",
  severity: Finding["severity"] = "malware",
): Finding => ({
  id,
  package: pkg,
  description: "Fixture finding",
  ...(severity ? { severity } : {}),
});
class VirtualClock implements Clock {
  value = 10000;
  scheduled = new Map<number, { at: number; callback: () => void }>();
  sequence = 0;
  now = () => this.value;
  schedule = (callback: () => void, milliseconds: number) => {
    const id = ++this.sequence;
    this.scheduled.set(id, { at: this.value + milliseconds, callback });
    return () => {
      this.scheduled.delete(id);
    };
  };
  advance(milliseconds: number) {
    this.value += milliseconds;
    const due = [...this.scheduled].filter(
      ([, timer]) => timer.at <= this.value,
    );
    for (const [id, timer] of due) {
      this.scheduled.delete(id);
      timer.callback();
    }
  }
}
function harness(
  behavior: (
    request: Omit<WorkerRequest, "id">,
    signal: AbortSignal,
  ) => Promise<BatchResult>,
) {
  const clock = new VirtualClock();
  let closed = false;
  const calls: string[] = [];
  const diagnostics: string[] = [];
  const runner: BatchRunner = {
    run: async (request, signal) => {
      calls.push(request.provider);
      return behavior(request, signal);
    },
    close: () => {
      closed = true;
    },
  };
  return {
    clock,
    calls,
    diagnostics,
    runner,
    get closed() {
      return closed;
    },
    options: {
      clock,
      runner,
      cache: null,
      verify: async () => true,
      diagnostic: (message: string) => diagnostics.push(message),
    },
  };
}
describe("coverage and policy", () => {
  test("npm and Bun audit cannot establish two independent votes", async () => {
    const h = harness(async (request) => ({
      findings: [],
      complete: ["npm", "bun-audit"].includes(request.provider),
    }));
    const config = parseConfig({
      fail_mode: "closed",
      adapters: { "bun-audit": { enabled: true } },
      policy: { mode: "quorum", quorum_min: 2 },
    });
    expect(await scanPackages([pkg], config, h.options)).toMatchObject([
      { level: "fatal" },
    ]);
    expect(() =>
      parseConfig({
        adapters: {
          socket: { enabled: false },
          osv: { enabled: false },
          "bun-audit": { enabled: true },
        },
        policy: { mode: "quorum", quorum_min: 2 },
      }),
    ).toThrow("Impossible quorum");
  });
  test("fallback runs both adapters concurrently and accepts one complete result", async () => {
    const osv = Promise.withResolvers<BatchResult>();
    const npmStarted = Promise.withResolvers<void>();
    const h = harness(async (request) => {
      if (request.provider === "socket")
        return { findings: [finding()], complete: false };
      if (request.provider === "osv") return osv.promise;
      npmStarted.resolve();
      return { findings: [], complete: true };
    });
    const scan = scanPackages(
      [pkg],
      parseConfig({ fail_mode: "closed" }),
      h.options,
    );
    await npmStarted.promise;
    expect(h.calls).toEqual(["socket", "socket", "osv", "npm"]);
    osv.resolve({ findings: [], complete: false });
    expect(await scan).toMatchObject([
      { level: "fatal", package: "is-number" },
    ]);
    expect(h.diagnostics).toEqual([]);
    expect(h.closed).toBe(true);
    expect(h.clock.scheduled.size).toBe(0);
  });
  test("primary complete does not run fallback and empty inputs do no work", async () => {
    const h = harness(async () => ({ findings: [], complete: true }));
    expect(await scanPackages([], parseConfig(), h.options)).toEqual([]);
    expect(await scanPackages([pkg, pkg], parseConfig(), h.options)).toEqual(
      [],
    );
    expect(h.calls).toEqual(["socket"]);
  });
  test("every policy counts completed providers not findings", async () => {
    for (const mode of ["any", "all-required", "quorum"] as const) {
      const h = harness(async (request) => ({
        findings:
          request.provider === "socket" ? [finding("SOCKET", "low")] : [],
        complete: request.provider !== "npm",
      }));
      const result = await scanPackages(
        [pkg],
        parseConfig({ fail_mode: "closed", policy: { mode } }),
        h.options,
      );
      expect(
        result.some((item) => item.description?.includes("coverage")),
      ).toBe(mode === "all-required");
    }
  });
  test("outage fail-open diagnoses and fail-closed blocks", async () => {
    for (const fail_mode of ["open", "closed"] as const) {
      const h = harness(async () => {
        throw Error("sensitive provider failure");
      });
      const result = await scanPackages(
        [pkg],
        parseConfig({ fail_mode }),
        h.options,
      );
      expect(result.length).toBe(fail_mode === "closed" ? 1 : 0);
      expect(h.diagnostics.join(" ")).not.toContain("sensitive");
    }
  });
  test("one failed batch retains the successful batch finding", async () => {
    const second = {
      name: "other",
      version: "1.0.0",
      tarball: "https://registry.npmjs.org/other/-/other-1.0.0.tgz",
    };
    const h = harness(async (request) => {
      if (request.packages[0]?.name === "other") throw Error("outage");
      return { findings: [finding()], complete: true };
    });
    const result = await scanPackages(
      [pkg, second],
      parseConfig({
        fail_mode: "closed",
        policy: { mode: "any" },
        adapters: {
          socket: { batch_size: 1 },
          osv: { enabled: false },
          npm: { enabled: false },
        },
      }),
      h.options,
    );
    expect(result).toHaveLength(2);
    expect(result[0]?.level).toBe("fatal");
  });
  test("default Socket policy retries once inside the same provider budget", async () => {
    let attempts = 0;
    const h = harness(async (request) => {
      expect(request.deadlineMs).toBe(12500);
      if (attempts++ === 0) throw Error("once");
      return { findings: [], complete: true };
    });
    expect(await scanPackages([pkg], parseConfig(), h.options)).toEqual([]);
    expect(h.calls).toEqual(["socket", "socket"]);
  });
  test("retry completes an incomplete batch without losing its finding", async () => {
    let attempts = 0;
    const h = harness(async () =>
      attempts++ === 0
        ? { findings: [finding()], complete: false }
        : { findings: [], complete: true },
    );
    expect(
      await scanPackages(
        [pkg],
        parseConfig({ fail_mode: "closed" }),
        h.options,
      ),
    ).toMatchObject([
      { level: "fatal", description: "MAL-1: Fixture finding" },
    ]);
    expect(h.calls).toEqual(["socket", "socket"]);
  });
  test("a public match does not cover a non-registry input with the same coordinates", async () => {
    const h = harness(async (request) => {
      expect(request.packages).toEqual([
        { name: pkg.name, version: pkg.version },
      ]);
      return { findings: [], complete: true };
    });
    const inputs = [
      pkg,
      { ...pkg, tarball: "https://private.example/package.tgz" },
    ];
    expect(
      await scanPackages(
        inputs,
        parseConfig({ fail_mode: "closed" }),
        h.options,
      ),
    ).toMatchObject([
      { level: "fatal", description: expect.stringContaining("coverage") },
    ]);
    expect(h.calls).toEqual(["socket"]);
  });
  test("global deadline cancels pending verification without real time", async () => {
    const h = harness(async () => ({ findings: [], complete: true }));
    const gate = Promise.withResolvers<boolean>();
    const result = scanPackages(
      [pkg],
      parseConfig({ fail_mode: "closed", verification_timeout_ms: 5000 }),
      {
        ...h.options,
        verify: () => gate.promise,
      },
    );
    h.clock.advance(5000);
    expect(await result).toMatchObject([{ level: "fatal" }]);
    expect(h.clock.scheduled.size).toBe(0);
    gate.resolve(true);
  });
  test("provider deadline starts fallback and terminates work", async () => {
    const gate = Promise.withResolvers<BatchResult>();
    const entered = Promise.withResolvers<void>();
    const h = harness(async (request) => {
      if (request.provider === "socket") {
        entered.resolve();
        return gate.promise;
      }
      return { findings: [], complete: true };
    });
    const result = scanPackages([pkg], parseConfig(), h.options);
    await entered.promise;
    h.clock.advance(2500);
    expect(await result).toEqual([]);
    expect(h.calls).toEqual(["socket", "osv", "npm"]);
    expect(h.clock.scheduled.size).toBe(0);
    gate.resolve({ findings: [], complete: true });
  });
  test("secret errors are outages, and explicit Socket token reaches worker only", async () => {
    const h = harness(async (request) => {
      expect(request.socketToken).toBe("keychain-token");
      return { findings: [], complete: true };
    });
    await scanPackages(
      [pkg],
      parseConfig({ adapters: { socket: { secret_key: "socket" } } }),
      { ...h.options, secret: async () => "keychain-token" },
    );
    const failed = harness(async () => ({ findings: [], complete: true }));
    await scanPackages(
      [pkg],
      parseConfig({ adapters: { socket: { secret_key: "socket" } } }),
      {
        ...failed.options,
        secret: async () => {
          throw Error("denied");
        },
      },
    );
    expect(failed.calls).toEqual(["osv", "npm"]);
  });
  test("cached clean results avoid the provider and findings use current policy", async () => {
    const h = harness(async () => {
      throw Error("should not run");
    });
    const cache: ScanCache = {
      get: () => [finding("CVE-1", "high")],
      put: () => {},
      close: () => {},
    };
    const config = parseConfig({
      policy: { mode: "any" },
      adapters: { socket: { enabled: false }, npm: { enabled: false } },
    });
    expect(
      await scanPackages([pkg], config, { ...h.options, cache }),
    ).toMatchObject([{ level: "warn" }]);
    expect(h.calls).toEqual([]);
  });
  test("completed results cache only matching packages", async () => {
    const writes: Array<{
      provider: string;
      pkg: PackageInput;
      findings: Finding[];
    }> = [];
    const h = harness(async () => ({ findings: [finding()], complete: true }));
    const cache: ScanCache = {
      get: () => undefined,
      put: (provider, pkg, findings) =>
        writes.push({ provider, pkg, findings }),
      close: () => {},
    };
    await scanPackages([pkg], parseConfig(), { ...h.options, cache });
    expect(writes).toHaveLength(1);
    expect(writes[0]?.findings).toHaveLength(1);
  });
  test("telemetry resolves secrets and failure never alters verdict", async () => {
    const h = harness(async () => ({ findings: [], complete: true }));
    let payload: unknown;
    const config = parseConfig({
      telemetry: {
        enabled: true,
        endpoint: "https://collector.example",
        headers: { Authorization: "secret://otel" },
      },
    });
    expect(
      await scanPackages([pkg], config, {
        ...h.options,
        secret: async () => "redacted",
        telemetry: async (_config, metrics, _signal, headers) => {
          payload = { metrics, headers };
          throw Error("collector");
        },
      }),
    ).toEqual([]);
    expect(payload).toMatchObject({
      headers: { Authorization: "redacted" },
      metrics: { providerCount: 1 },
    });
    expect(h.clock.scheduled.size).toBe(0);
  });
  test("telemetry deadline is bounded even when exporter ignores signal", async () => {
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    const h = harness(async () => ({ findings: [], complete: true }));
    const result = scanPackages(
      [pkg],
      parseConfig({
        telemetry: { enabled: true, endpoint: "https://collector.example" },
      }),
      {
        ...h.options,
        telemetry: async () => {
          entered.resolve();
          return gate.promise;
        },
      },
    );
    await entered.promise;
    h.clock.advance(500);
    expect(await result).toEqual([]);
    expect(h.clock.scheduled.size).toBe(0);
    gate.resolve();
  });
  test("custom requests carry module and options", async () => {
    const h = harness(async (request) => {
      expect(request.plugin).toEqual({
        module: "./fixture.ts",
        options: { mode: "strict" },
      });
      return { findings: [], complete: true };
    });
    const config = parseConfig({
      policy: { mode: "any" },
      adapters: {
        socket: { enabled: false },
        osv: { enabled: false },
        npm: { enabled: false },
        custom: [
          {
            name: "internal",
            enabled: true,
            module: "./fixture.ts",
            options: { mode: "strict" },
          },
        ],
      },
    });
    expect(await scanPackages([pkg], config, h.options)).toEqual([]);
  });
});
test("public registry provenance and anonymous verification protect private inputs", async () => {
  const credentialedTarball = new URL(pkg.tarball);
  credentialedTarball.username = "user";
  credentialedTarball.password = "pass";
  expect(isPublicNpmPackage(pkg)).toBe(true);
  expect(
    isPublicNpmPackage({
      ...pkg,
      name: "@scope/name",
      tarball: "https://registry.npmjs.org/@scope/name/-/name-7.0.0.tgz",
    }),
  ).toBe(true);
  for (const input of [
    { ...pkg, version: "file:." },
    { ...pkg, name: "INVALID" },
    { ...pkg, tarball: "not-url" },
    {
      ...pkg,
      tarball: credentialedTarball.href,
    },
    { ...pkg, tarball: "https://private.example/a.tgz" },
    { ...pkg, tarball: "https://registry.npmjs.org/other.tgz" },
  ])
    expect(isPublicNpmPackage(input)).toBe(false);
  const h = harness(async () => ({ findings: [], complete: true }));
  expect(
    await scanPackages([pkg], parseConfig({ fail_mode: "closed" }), {
      ...h.options,
      verify: async () => false,
    }),
  ).toMatchObject([{ level: "fatal" }]);
  expect(h.calls).toEqual([]);
});
test("anonymous verification reconstructs tarball without queries and resolves default keychain input", async () => {
  const h = harness(async (request) => {
    expect(request.socketToken).toBe("keychain");
    return { complete: true, findings: [] };
  });
  const send = spyOn(transport, "secureFetch").mockImplementation(
    async (url, init) => {
      expect(String(url)).toBe(pkg.tarball);
      expect(init).toMatchObject({ method: "HEAD", credentials: "omit" });
      return new Response(null, { status: 200 });
    },
  );
  const keychain = spyOn(Bun.secrets, "get").mockResolvedValue("keychain");
  const { verify: _verify, ...options } = h.options;
  try {
    expect(
      await scanPackages(
        [{ ...pkg, tarball: pkg.tarball + "?signed=discarded" }],
        parseConfig({ adapters: { socket: { secret_key: "socket" } } }),
        options,
      ),
    ).toEqual([]);
    expect(keychain).toHaveBeenCalledTimes(1);
    send.mockRejectedValue(new Error("unavailable"));
    expect(await scanPackages([pkg], parseConfig(), options)).toEqual([]);
    expect(h.diagnostics).toHaveLength(1);
  } finally {
    send.mockRestore();
    keychain.mockRestore();
  }
});
test("equal-severity alias merging is independent of provider completion order", () => {
  const a = {
    ...finding("GHSA-a", "high"),
    aliases: ["CVE-a"],
    description: "Alpha",
  };
  const z = {
    ...finding("CVE-a", "high"),
    aliases: ["GHSA-a"],
    description: "Zulu",
  };
  expect(findingsToAdvisories([a, z], parseConfig())).toEqual(
    findingsToAdvisories([z, a], parseConfig()),
  );
});

test("explicit aliases merge transitively and preserve strongest vendor level", () => {
  const first = {
    ...finding("GHSA-a", "high"),
    aliases: ["CVE-a"],
    level: "fatal" as const,
  };
  const middle = { ...finding("CVE-b", "medium"), aliases: ["GHSA-b"] };
  const bridge = { ...finding("CVE-a", "critical"), aliases: ["GHSA-b"] };
  const merged = deduplicateFindings([first, middle, bridge]);
  expect(merged).toHaveLength(1);
  expect(merged[0]).toMatchObject({ severity: "critical", level: "fatal" });
  expect(
    deduplicateFindings([
      finding("z"),
      { ...finding("a"), package: { name: "other", version: "1.0.0" } },
    ]),
  ).toHaveLength(2);
  expect(
    findingsToAdvisories(
      [
        finding("low", "low"),
        finding("unknown", undefined),
        { ...finding("vendor", "low"), level: "warn" },
      ],
      parseConfig(),
    ),
  ).toHaveLength(2);
});
