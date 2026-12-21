import type {
  BatchResult,
  WorkerMessage,
  WorkerRequest,
  WorkerResponse,
} from "./adapter.ts";
export interface BatchRunner {
  run(
    request: Omit<WorkerRequest, "id">,
    signal: AbortSignal,
  ): Promise<BatchResult>;
  close(): void;
}
interface Job {
  request: WorkerRequest;
  signal: AbortSignal;
  resolve(result: BatchResult): void;
  reject(error: Error): void;
  abort(): void;
}
export interface WorkerHandle {
  onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(value: WorkerMessage): void;
  terminate(): void;
  addEventListener?(type: "close", listener: () => void): void;
}
interface Slot {
  worker: WorkerHandle;
  job?: Job;
}
function stopWorker({ worker, job }: Slot): void {
  // Allow audit to reap its child and remove the temporary lockfile before exit.
  if (job?.request.provider === "bun-audit") {
    const terminate = () => worker.terminate();
    worker.onmessage = terminate;
    worker.onerror = terminate;
    try {
      worker.postMessage({ cancel: job.request.id });
      return;
    } catch {
      // The worker may already have exited.
    }
  }
  worker.terminate();
}
export class WorkerRunner implements BatchRunner {
  private slots: Slot[] = [];
  private queue: Job[] = [];
  private sequence = 0;
  private closed = false;
  constructor(
    private readonly limit = 4,
    private readonly createWorker: () => WorkerHandle = () =>
      new Worker(
        new URL(
          import.meta.url.endsWith(".js") ? "./worker.js" : "./worker.ts",
          import.meta.url,
        ).href,
      ),
  ) {}
  run(
    request: Omit<WorkerRequest, "id">,
    signal: AbortSignal,
  ): Promise<BatchResult> {
    if (this.closed || signal.aborted)
      return Promise.reject(new Error("Scan cancelled"));
    return new Promise((resolve, reject) => {
      const job: Job = {
        request: { ...request, id: ++this.sequence },
        signal,
        resolve,
        reject,
        abort: () => {
          const index = this.queue.indexOf(job);
          if (index >= 0) this.queue.splice(index, 1);
          const slot = this.slots.find((item) => item.job === job);
          if (slot) {
            this.slots.splice(this.slots.indexOf(slot), 1);
            stopWorker(slot);
          }
          signal.removeEventListener("abort", job.abort);
          reject(new Error("Scan cancelled"));
          this.dispatch();
        },
      };
      signal.addEventListener("abort", job.abort, { once: true });
      this.queue.push(job);
      this.dispatch();
    });
  }
  private dispatch(): void {
    if (this.closed) return;
    while (this.queue.length) {
      let slot = this.slots.find((item) => !item.job);
      if (!slot && this.slots.length < this.limit) {
        try {
          const worker = this.createWorker();
          slot = { worker };
          this.slots.push(slot);
          const active = slot;
          worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
            if (!active.job || event.data?.id !== active.job.request.id) return;
            const response = event.data;
            this.finish(
              active,
              "result" in response ? response.result : undefined,
            );
            this.dispatch();
          };
          const fail = () => {
            if (!this.slots.includes(active)) return;
            this.slots = this.slots.filter((item) => item !== active);
            worker.terminate();
            this.finish(active, undefined);
            this.dispatch();
          };
          worker.onerror = fail;
          worker.addEventListener?.("close", fail);
        } catch {
          const job = this.queue.shift();
          job?.signal.removeEventListener("abort", job.abort);
          job?.reject(new Error("Worker unavailable"));
          continue;
        }
      }
      if (!slot) return;
      const job = this.queue.shift();
      if (!job) return;
      slot.job = job;
      try {
        slot.worker.postMessage(job.request);
      } catch {
        this.finish(slot, undefined);
      }
    }
  }
  private finish(slot: Slot, result: BatchResult | undefined): void {
    const job = slot.job;
    if (!job) return;
    delete slot.job;
    job.signal.removeEventListener("abort", job.abort);
    if (
      result &&
      Array.isArray(result.findings) &&
      typeof result.complete === "boolean"
    )
      job.resolve(result);
    else job.reject(new Error("Provider unavailable"));
  }
  close(): void {
    this.closed = true;
    for (const job of this.queue.splice(0)) {
      job.signal.removeEventListener("abort", job.abort);
      job.reject(new Error("Scan cancelled"));
    }
    for (const slot of this.slots.splice(0)) {
      stopWorker(slot);
      if (slot.job) {
        slot.job.signal.removeEventListener("abort", slot.job.abort);
        slot.job.reject(new Error("Scan cancelled"));
      }
    }
  }
}
