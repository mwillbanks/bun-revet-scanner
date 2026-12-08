import type { SecureFetch } from "./adapter.ts";
import type { ScannerConfig } from "./config.ts";
import { secureFetch } from "./transport.ts";
export interface ScanMetrics {
  durationMs: number;
  timestampMs: number;
  providerCount: number;
  completedProviders: number;
  cacheHits: number;
}
export async function exportTelemetry(
  config: ScannerConfig["telemetry"],
  metrics: ScanMetrics,
  signal: AbortSignal,
  headers: Record<string, string> = {},
  send: SecureFetch = secureFetch,
): Promise<void> {
  if (!config.enabled || !config.endpoint || signal.aborted) return;
  const endpoint = config.endpoint.replace(/\/$/, "");
  const attributes = Object.entries(metrics).map(([key, value]) => ({
    key,
    value: { doubleValue: value },
  }));
  const traceId = crypto.randomUUID().replaceAll("-", "");
  const spanId = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
  const end = BigInt(Math.trunc(metrics.timestampMs * 1_000_000));
  const start = end - BigInt(Math.trunc(metrics.durationMs * 1_000_000));
  const payloads: Array<[string, unknown]> = [];
  if (config.traces)
    payloads.push([
      "traces",
      {
        resourceSpans: [
          {
            scopeSpans: [
              {
                scope: { name: "bun-revet-scanner" },
                spans: [
                  {
                    traceId,
                    spanId,
                    name: "bun.security.scan",
                    startTimeUnixNano: start.toString(),
                    endTimeUnixNano: end.toString(),
                    attributes,
                  },
                ],
              },
            ],
          },
        ],
      },
    ]);
  if (
    config.logs ||
    (config.errors && metrics.completedProviders < metrics.providerCount)
  )
    payloads.push([
      "logs",
      {
        resourceLogs: [
          {
            scopeLogs: [
              {
                scope: { name: "bun-revet-scanner" },
                logRecords: [
                  {
                    severityNumber:
                      metrics.completedProviders === metrics.providerCount
                        ? 9
                        : 13,
                    body: { stringValue: "Scan completed" },
                    attributes,
                  },
                ],
              },
            ],
          },
        ],
      },
    ]);
  await Promise.allSettled(
    payloads.map(async ([kind, body]) => {
      await send(`${endpoint}/v1/${kind}`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
    }),
  );
}
