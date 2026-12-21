import { isMainThread } from "node:worker_threads";
import type {
  Adapter,
  WorkerMessage,
  WorkerRequest,
  WorkerResponse,
} from "./adapter.ts";
import { npm } from "./providers/npm.ts";
import { bunAudit } from "./providers/bun-audit.ts";
import { osv } from "./providers/osv.ts";
import { socket } from "./providers/socket.ts";
import { secureFetch, installSocketGuards } from "./transport.ts";

export async function loadAdapter(request: WorkerRequest): Promise<Adapter> {
  if (request.provider === "socket") return socket;
  if (request.provider === "osv") return osv;
  if (request.provider === "npm") return npm;
  if (request.provider === "bun-audit") return bunAudit;
  if (!request.plugin) throw new Error("Missing plugin");
  const module: unknown = await import(request.plugin.module);
  if (
    !module ||
    typeof module !== "object" ||
    !("adapter" in module) ||
    typeof (module as { adapter?: Adapter }).adapter?.scan !== "function"
  )
    throw new Error("Invalid plugin");
  return (module as { adapter: Adapter }).adapter;
}
export interface WorkerRuntime {
  now(): number;
  timeout(remainingMs: number): AbortSignal;
}
const runtime: WorkerRuntime = {
  now: Date.now,
  timeout: AbortSignal.timeout,
};
export async function executeRequest(
  request: WorkerRequest,
  load: (request: WorkerRequest) => Promise<Adapter> = loadAdapter,
  clock: WorkerRuntime = runtime,
  cancellation?: AbortSignal,
): Promise<WorkerResponse> {
  let restore: (() => void) | undefined;
  const oldToken = Bun.env.SOCKET_API_TOKEN;
  try {
    let signal = new AbortController().signal;
    if (request.deadlineMs !== undefined) {
      const remaining = Math.ceil(request.deadlineMs - clock.now());
      if (!Number.isFinite(remaining) || remaining <= 0)
        throw new Error("Provider deadline expired");
      signal = clock.timeout(remaining);
    }
    if (cancellation) signal = AbortSignal.any([signal, cancellation]);
    if (request.provider === "socket") {
      restore = installSocketGuards();
      if (request.socketToken) Bun.env.SOCKET_API_TOKEN = request.socketToken;
    }
    const adapter = await load(request);
    signal.throwIfAborted();
    const result = await adapter.scan(
      request.packages,
      { fetch: secureFetch, options: request.plugin?.options ?? {} },
      signal,
    );
    return { id: request.id, result };
  } catch {
    return { id: request.id, error: true };
  } finally {
    restore?.();
    if (oldToken === undefined) delete Bun.env.SOCKET_API_TOKEN;
    else Bun.env.SOCKET_API_TOKEN = oldToken;
  }
}
export interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerMessage>) => Promise<void>) | null;
  postMessage(response: WorkerResponse): void;
}
export function registerWorker(scope: WorkerScope): void {
  let active: { id: number; controller: AbortController } | undefined;
  scope.onmessage = async ({ data }) => {
    if ("cancel" in data) {
      if (active?.id === data.cancel) active.controller.abort();
      return;
    }
    active = { id: data.id, controller: new AbortController() };
    const response = await executeRequest(
      data,
      loadAdapter,
      runtime,
      active.controller.signal,
    );
    active = undefined;
    scope.postMessage(response);
  };
}
if (!isMainThread) registerWorker(self as unknown as WorkerScope);
