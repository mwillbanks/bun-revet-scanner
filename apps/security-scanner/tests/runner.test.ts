import { expect, test } from "bun:test";
import type {
  BatchResult,
  WorkerRequest,
  WorkerResponse,
} from "../src/adapter.ts";
import { WorkerRunner, type WorkerHandle } from "../src/runner.ts";
class FakeWorker {
  onmessage: WorkerHandle["onmessage"] = null;
  onerror: WorkerHandle["onerror"] = null;
  messages: WorkerRequest[] = [];
  terminated = false;
  closeListener?: () => void;
  addEventListener(_type: "close", listener: () => void) {
    this.closeListener = listener;
  }
  postMessage(value: WorkerRequest) {
    this.messages.push(value);
  }
  terminate() {
    this.terminated = true;
  }
  respond(result: BatchResult, id = this.messages.at(-1)!.id) {
    this.onmessage?.({ data: { id, result } } as MessageEvent<WorkerResponse>);
  }
  fail() {
    this.onerror?.({} as ErrorEvent);
  }
}
const request = {
  provider: "osv",
  packages: [{ name: "fixture", version: "1.0.0" }],
};
test("worker pool caps concurrency and reuses idle workers", async () => {
  const workers: FakeWorker[] = [];
  const pool = new WorkerRunner(1, () => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as WorkerHandle;
  });
  const signal = new AbortController().signal;
  const first = pool.run(request, signal);
  const second = pool.run(request, signal);
  expect(workers).toHaveLength(1);
  workers[0]!.respond({ findings: [], complete: true }, 999);
  workers[0]!.respond({ findings: [], complete: true });
  expect(await first).toEqual({ findings: [], complete: true });
  expect(workers[0]!.messages).toHaveLength(2);
  workers[0]!.respond({ findings: [], complete: false });
  expect(await second).toEqual({ findings: [], complete: false });
  workers[0]!.respond({ findings: [], complete: true });
  pool.close();
  expect(workers[0]!.terminated).toBe(true);
  await expect(pool.run(request, signal)).rejects.toThrow("cancelled");
});
test("cancel queued and active work without leaving workers", async () => {
  const worker = new FakeWorker();
  const pool = new WorkerRunner(1, () => worker as unknown as WorkerHandle);
  const active = new AbortController();
  const queued = new AbortController();
  const first = pool.run(request, active.signal);
  const second = pool.run(request, queued.signal);
  const firstRejected = first.catch((error) => error as Error);
  const secondRejected = second.catch((error) => error as Error);
  queued.abort();
  active.abort();
  expect(await firstRejected).toBeInstanceOf(Error);
  expect(await secondRejected).toBeInstanceOf(Error);
  expect(worker.terminated).toBe(true);
  pool.close();
  const already = new AbortController();
  already.abort();
  await expect(pool.run(request, already.signal)).rejects.toThrow();
});
test("cancelling a worker that reports close immediately keeps its replacement", async () => {
  const workers: FakeWorker[] = [];
  const pool = new WorkerRunner(1, () => {
    const worker = new FakeWorker();
    workers.push(worker);
    worker.terminate = () => worker.closeListener?.();
    return worker as unknown as WorkerHandle;
  });
  const cancelled = new AbortController();
  const first = pool
    .run(request, cancelled.signal)
    .catch((error: unknown) => error);
  const second = pool.run(request, new AbortController().signal);
  cancelled.abort();
  expect(await first).toBeInstanceOf(Error);
  const third = pool.run(request, new AbortController().signal);
  expect(workers).toHaveLength(2);
  workers[1]!.respond({ complete: true, findings: [] });
  await second;
  workers[1]!.respond({ complete: true, findings: [] });
  await third;
  pool.close();
});
test("errored worker is removed before queued work dispatches", async () => {
  const workers: FakeWorker[] = [];
  const pool = new WorkerRunner(1, () => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as WorkerHandle;
  });
  const first = pool.run(request, new AbortController().signal);
  const failed = first.catch((error) => error as Error);
  const second = pool.run(request, new AbortController().signal);
  workers[0]!.closeListener?.();
  expect(await failed).toBeInstanceOf(Error);
  expect(workers).toHaveLength(2);
  expect(workers[0]!.messages).toHaveLength(1);
  workers[1]!.respond({ findings: [], complete: true });
  await second;
  pool.close();
});
test("worker failures and shutdown reject all owned jobs", async () => {
  const pool = new WorkerRunner(1, () => {
    throw Error("no worker");
  });
  await expect(pool.run(request, new AbortController().signal)).rejects.toThrow(
    "unavailable",
  );
  pool.close();
  const worker = new FakeWorker();
  const active = new WorkerRunner(1, () => worker as unknown as WorkerHandle);
  const first = active.run(request, new AbortController().signal);
  const second = active.run(request, new AbortController().signal);
  const assertions = [
    first.catch((error) => error as Error),
    second.catch((error) => error as Error),
  ];
  active.close();
  for (const error of await Promise.all(assertions))
    expect(error).toBeInstanceOf(Error);
  const bad = new FakeWorker();
  bad.postMessage = () => {
    throw Error("clone");
  };
  const broken = new WorkerRunner(1, () => bad as unknown as WorkerHandle);
  await expect(
    broken.run(request, new AbortController().signal),
  ).rejects.toThrow("unavailable");
  broken.close();
});
test("explicit worker errors are scan failures not clean results", async () => {
  const worker = new FakeWorker();
  const pool = new WorkerRunner(1, () => worker as unknown as WorkerHandle);
  const promise = pool.run(request, new AbortController().signal);
  worker.onmessage?.({
    data: { id: worker.messages[0]!.id, error: true },
  } as MessageEvent<WorkerResponse>);
  await expect(promise).rejects.toThrow();
  pool.close();
});
