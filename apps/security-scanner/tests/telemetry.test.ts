import { expect, test } from "bun:test";
import type { SecureFetch } from "../src/adapter.ts";
import { parseConfig } from "../src/config.ts";
import { exportTelemetry } from "../src/telemetry.ts";
const metrics = {
  timestampMs: 10000,
  durationMs: 10,
  providerCount: 2,
  completedProviders: 1,
  cacheHits: 3,
};
test("OTLP exports only aggregate values and valid span timestamps", async () => {
  const requests: Array<{
    url: string;
    body: Record<string, unknown>;
    headers: HeadersInit | undefined;
  }> = [];
  const send: SecureFetch = async (url, init) => {
    requests.push({
      url: String(url),
      body: JSON.parse(String(init?.body)),
      headers: init?.headers,
    });
    return new Response(null, { status: 204 });
  };
  const config = parseConfig({
    telemetry: { enabled: true, endpoint: "https://collector.example/" },
  }).telemetry;
  await exportTelemetry(
    config,
    metrics,
    new AbortController().signal,
    { Authorization: "secret" },
    send,
  );
  expect(requests.map((item) => item.url)).toEqual([
    "https://collector.example/v1/traces",
    "https://collector.example/v1/logs",
  ]);
  expect(JSON.stringify(requests[0]?.body)).toContain(
    '"startTimeUnixNano":"9990000000"',
  );
  expect(JSON.stringify(requests[0]?.body)).not.toContain("secret");
  expect(requests[0]?.headers).toMatchObject({
    Authorization: "secret",
    "Content-Type": "application/json",
  });
});
test("disabled, cancelled and failing collectors cannot fail scanning", async () => {
  let count = 0;
  const send: SecureFetch = async () => {
    count++;
    throw Error("down");
  };
  const aborted = new AbortController();
  aborted.abort();
  await exportTelemetry(
    parseConfig().telemetry,
    metrics,
    new AbortController().signal,
    {},
    send,
  );
  const config = parseConfig({
    telemetry: {
      enabled: true,
      endpoint: "https://collector.example",
      traces: false,
      logs: false,
      errors: false,
    },
  }).telemetry;
  await exportTelemetry(config, metrics, aborted.signal, {}, send);
  await exportTelemetry(
    config,
    metrics,
    new AbortController().signal,
    {},
    send,
  );
  expect(count).toBe(0);
  await exportTelemetry(
    { ...config, traces: true, logs: true },
    { ...metrics, completedProviders: 2 },
    new AbortController().signal,
    {},
    send,
  );
  expect(count).toBe(2);
});
