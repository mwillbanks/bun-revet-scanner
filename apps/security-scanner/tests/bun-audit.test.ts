import { bunExecutable } from "../src/bun-executable.ts";
import { WorkerRunner, type WorkerHandle } from "../src/runner.ts";
import { registerWorker, type WorkerScope } from "../src/worker.ts";
import { expect, test } from "bun:test";
import { bunAudit, createBunAudit } from "../src/providers/bun-audit.ts";

const packages = ["1.0.0", "2.0.0"].map((version) => ({
  name: "example",
  version,
}));
function scan(code: number, output: unknown) {
  return createBunAudit(async () => ({ code, output })).scan(
    packages,
    { fetch, options: {} },
    new AbortController().signal,
  );
}
test("Bun audit accepts findings on exit one and matches exact versions", async () => {
  const result = await scan(1, {
    example: [
      {
        id: 42,
        title: "Advisory",
        severity: "moderate",
        vulnerable_versions: "<2",
      },
    ],
  });
  expect(result.complete).toBe(true);
  expect(result.findings).toEqual([
    {
      package: packages[0]!,
      id: "42",
      description: "Advisory",
      severity: "medium",
      aliases: [],
    },
  ]);
  expect(await scan(0, {})).toEqual({ complete: true, findings: [] });
});
test("failed or malformed audits never clear a batch", async () => {
  await expect(scan(1, {})).rejects.toThrow();
  await expect(scan(2, {})).rejects.toThrow();
  await expect(scan(0, { unexpected: [] })).rejects.toThrow();
});

test("a cancelled native audit stops before creating the temporary project", async () => {
  const reason = new Error("cancelled");
  await expect(
    bunAudit.scan(packages, { fetch, options: {} }, AbortSignal.abort(reason)),
  ).rejects.toThrow("cancelled");
});

test("compiled commands resolve Bun before stripping the environment", () => {
  expect(bunExecutable("/$bunfs/root/cli", () => "/tools/bun")).toBe(
    "/tools/bun",
  );
  expect(() => bunExecutable("B:/~BUN/$bunfs/cli", () => null)).toThrow("PATH");
});
test("invalid advisory ranges cannot establish coverage", async () => {
  await expect(
    scan(1, {
      example: [
        { id: 1, title: "invalid", vulnerable_versions: "not-a-version" },
      ],
    }),
  ).rejects.toThrow();
});
test("worker cancellation reaches the audit before subprocess creation", async () => {
  const replies: unknown[] = [];
  const scope: WorkerScope = {
    onmessage: null,
    postMessage: (result) => replies.push(result),
  };
  registerWorker(scope);
  const pending = scope.onmessage!(
    new MessageEvent("message", {
      data: { id: 1, provider: "bun-audit", packages },
    }),
  );
  await scope.onmessage!(new MessageEvent("message", { data: { cancel: 1 } }));
  await pending;
  expect(replies).toEqual([{ id: 1, error: true }]);
});
test("cancelled audit workers retire after cleanup, not during the scan", async () => {
  for (const close of [false, true]) {
    const events: unknown[] = [];
    const worker: WorkerHandle = {
      onmessage: null,
      onerror: null,
      postMessage: (message) => events.push(message),
      terminate: () => events.push("terminated"),
    };
    const runner = new WorkerRunner(1, () => worker);
    const controller = new AbortController();
    const pending = runner.run(
      { provider: "bun-audit", packages },
      controller.signal,
    );
    if (close) runner.close();
    else controller.abort();
    await expect(pending).rejects.toThrow("cancelled");
    expect(events).toEqual([
      { id: 1, provider: "bun-audit", packages },
      { cancel: 1 },
    ]);
    worker.onmessage!(
      new MessageEvent("message", { data: { id: 1, error: true } }),
    );
    expect(events.at(-1)).toBe("terminated");
    runner.close();
  }
});
