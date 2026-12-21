import { expect, test } from "bun:test";
import type { Adapter, WorkerRequest } from "../src/adapter.ts";
import { createSocket } from "../src/providers/socket.ts";
import {
  executeRequest,
  loadAdapter,
  registerWorker,
  type WorkerScope,
} from "../src/worker.ts";

const request: WorkerRequest = {
  id: 1,
  provider: "custom",
  packages: [{ name: "example", version: "1.2.3" }],
};
test("registered worker replies to a complete message", async () => {
  let result: unknown;
  const scope: WorkerScope = {
    onmessage: null,
    postMessage: (response) => {
      result = response;
    },
  };
  registerWorker(scope);
  await scope.onmessage!(
    new MessageEvent("message", {
      data: {
        ...request,
        plugin: {
          module: new URL("./fixtures/provider.ts", import.meta.url).href,
          options: {},
        },
      },
    }),
  );
  expect(result).toEqual({ id: 1, result: { findings: [], complete: true } });
});
test("worker selects builtins and validates plugin modules", async () => {
  for (const provider of ["socket", "osv", "npm", "bun-audit"])
    expect(typeof (await loadAdapter({ ...request, provider })).scan).toBe(
      "function",
    );
  await expect(loadAdapter(request)).rejects.toThrow("Missing plugin");
  await expect(
    loadAdapter({
      ...request,
      plugin: {
        module: new URL("../src/providers/shared.ts", import.meta.url).href,
        options: {},
      },
    }),
  ).rejects.toThrow("Invalid plugin");
  const plugin = {
    module: new URL("./fixtures/provider.ts", import.meta.url).href,
    options: { complete: false },
  };
  expect(await executeRequest({ ...request, plugin })).toEqual({
    id: 1,
    result: { findings: [], complete: false },
  });
});
test("worker returns sanitized failures and restores worker credentials", async () => {
  const oldToken = Bun.env.SOCKET_API_TOKEN;
  const originalFetch = globalThis.fetch;
  const adapter: Adapter = {
    async scan() {
      expect(Bun.env.SOCKET_API_TOKEN).toBe("fixture-token");
      return { findings: [], complete: true };
    },
  };
  try {
    expect(
      await executeRequest(
        { ...request, provider: "socket", socketToken: "fixture-token" },
        async () => adapter,
      ),
    ).toEqual({ id: 1, result: { findings: [], complete: true } });
    expect(globalThis.fetch).toBe(originalFetch);
    expect(Bun.env.SOCKET_API_TOKEN).toBe(oldToken);
    Bun.env.SOCKET_API_TOKEN = "old";
    expect(
      await executeRequest({ ...request, provider: "socket" }, async () => {
        throw new Error("secret");
      }),
    ).toEqual({ id: 1, error: true });
    expect(Bun.env.SOCKET_API_TOKEN).toBe("old");
    expect(
      await executeRequest(request, async () => ({
        async scan() {
          throw new Error("secret");
        },
      })),
    ).toEqual({ id: 1, error: true });
  } finally {
    if (oldToken === undefined) delete Bun.env.SOCKET_API_TOKEN;
    else Bun.env.SOCKET_API_TOKEN = oldToken;
  }
});
test("provider budget aborts cooperative work without real time", async () => {
  const controller = new AbortController();
  let allocated = 0;
  const result = executeRequest(
    { ...request, deadlineMs: 150 },
    async () => ({
      scan(_packages, _context, signal) {
        expect(signal).toBe(controller.signal);
        return new Promise((resolve) => {
          signal.addEventListener(
            "abort",
            () => {
              resolve({ findings: [], complete: false });
            },
            { once: true },
          );
        });
      },
    }),
    {
      now: () => 100,
      timeout: (remaining) => {
        allocated = remaining;
        return controller.signal;
      },
    },
  );
  await Promise.resolve();
  expect(allocated).toBe(50);
  controller.abort();
  expect(await result).toEqual({
    id: 1,
    result: { findings: [], complete: false },
  });
});
test("expired startup budgets do not execute providers", async () => {
  let loaded = false;
  const clock = {
    now: () => 100,
    timeout: () => {
      throw new Error("Must not allocate");
    },
  };
  expect(
    await executeRequest(
      { ...request, deadlineMs: 100 },
      async () => {
        loaded = true;
        throw new Error("Must not load");
      },
      clock,
    ),
  ).toEqual({ id: 1, error: true });
  expect(loaded).toBe(false);
  const controller = new AbortController();
  let scanned = false;
  expect(
    await executeRequest(
      { ...request, deadlineMs: 101 },
      async () => {
        controller.abort();
        return {
          async scan() {
            scanned = true;
            return { findings: [], complete: true };
          },
        };
      },
      { now: clock.now, timeout: () => controller.signal },
    ),
  ).toEqual({ id: 1, error: true });
  expect(scanned).toBe(false);
});
test("Socket preserves a fatal finding before malformed vendor output", async () => {
  const adapter = createSocket(async () => ({
    version: "1",
    async scan() {
      return [
        {
          package: "example",
          level: "fatal",
          url: null,
          description: "blocked",
        },
        {
          package: "unexpected",
          level: "warn",
          url: null,
          description: "invalid",
        },
      ];
    },
  }));
  const result = await adapter.scan(
    request.packages,
    {
      options: {},
      fetch: async () => {
        throw new Error("unused");
      },
    },
    new AbortController().signal,
  );
  expect(result).toMatchObject({
    complete: false,
    findings: [{ level: "fatal", description: "blocked" }],
  });
});
test("Socket adapter delegates to official contract without mutating input", async () => {
  let submitted: Bun.Security.Package[] = [];
  const adapter = createSocket(async () => ({
    version: "1",
    async scan(info) {
      submitted = info.packages;
      return [
        {
          package: "example",
          level: "warn",
          url: null,
          description: "finding",
        },
      ];
    },
  }));
  expect(
    await adapter.scan(
      request.packages,
      {
        options: {},
        fetch: async () => {
          throw new Error("unused");
        },
      },
      new AbortController().signal,
    ),
  ).toMatchObject({ complete: true, findings: [{ level: "warn" }] });
  expect(submitted).toEqual([
    { name: "example", version: "1.2.3", requestedRange: "1.2.3", tarball: "" },
  ]);
  expect(submitted).not.toBe(request.packages);
});
