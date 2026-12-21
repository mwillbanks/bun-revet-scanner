import type { AdapterContext, Finding } from "../adapter.ts";

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export async function json(
  context: AdapterContext,
  url: string,
  signal: AbortSignal,
  body?: unknown,
): Promise<unknown> {
  const response = await context.fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Provider rejected request");
  }
  return readJson(response.body);
}
export async function readJson(
  body: ReadableStream<Uint8Array> | null,
): Promise<unknown> {
  const reader = body?.getReader();
  if (!reader) throw new Error("Provider returned no body");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > 2_000_000) throw new Error("Provider response is too large");
      chunks.push(part.value);
    }
  } catch (error) {
    await reader.cancel();
    throw error;
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}
export function severity(value: unknown): NonNullable<Finding["severity"]> {
  const normalized =
    typeof value === "string" ? value.toLowerCase() : "unknown";
  return ["malware", "critical", "high", "medium", "low"].includes(normalized)
    ? (normalized as NonNullable<Finding["severity"]>)
    : "unknown";
}
