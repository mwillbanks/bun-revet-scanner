import type { IncomingMessage } from "node:http";
import https from "node:https";
import type { SecureFetch } from "./adapter.ts";

const nativeFetch = globalThis.fetch;
export const socketHosts = [
  "firewall-api.socket.dev",
  "api.socket.dev",
] as const;

export function checkHttps(
  input: string | URL,
  hosts?: readonly string[],
): URL {
  const url = new URL(input);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (hosts && !hosts.includes(url.hostname))
  ) {
    throw new Error("Request requires an approved HTTPS destination");
  }
  return url;
}

export function createSecureFetch(
  fetcher: typeof fetch = nativeFetch,
  hosts?: readonly string[],
): SecureFetch {
  return async (input, init = {}) => {
    const url = checkHttps(input, hosts);
    // Bun 1.4.5 uses BoringSSL numeric protocol values for native fetch.
    return fetcher(url, {
      ...init,
      redirect: "error",
      tls: { minVersion: 0x0304, rejectUnauthorized: true },
    } as RequestInit);
  };
}
export const secureFetch = createSecureFetch();

export function installSocketGuards(
  hosts: readonly string[] = socketHosts,
): () => void {
  const originalFetch = globalThis.fetch;
  const originalRequest = https.request;
  const originalGet = https.get;
  const guardedFetch = createSecureFetch(originalFetch, hosts);
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    if (input instanceof Request)
      throw new Error("Socket Request objects are unsupported");
    return guardedFetch(input, init);
  }) as typeof fetch;

  https.request = ((...args: unknown[]) => {
    const first = args[0];
    const hasUrl = typeof first === "string" || first instanceof URL;
    const optionsIndex = hasUrl ? 1 : 0;
    const originalOptions = args[optionsIndex];
    const options =
      originalOptions && typeof originalOptions === "object"
        ? (originalOptions as https.RequestOptions)
        : {};
    const url = hasUrl
      ? checkHttps(first as string | URL, hosts)
      : checkHttps(
          new URL(
            `${options.protocol ?? "https:"}//${options.hostname ?? options.host ?? ""}${options.port ? `:${options.port}` : ""}${options.path ?? "/"}`,
          ),
          hosts,
        );
    const identityOptions = [
      "servername",
      "ca",
      "checkServerIdentity",
      "cert",
      "key",
      "pfx",
      "passphrase",
      "secureContext",
      "session",
      "pskCallback",
    ];
    if (
      options.socketPath ||
      options.createConnection ||
      options.agent ||
      identityOptions.some((key) => Object.hasOwn(options, key))
    )
      throw new Error("Socket transport overrides are unsupported");
    const callback = args.find((value) => typeof value === "function");
    const guardedOptions = {
      method: options.method,
      headers: options.headers,
      timeout: options.timeout,
      signal: options.signal,
      protocol: "https:",
      servername: url.hostname,
      hostname: url.hostname,
      port: url.port || 443,
      path: hasUrl ? url.pathname + url.search : options.path,
      minVersion: "TLSv1.3" as const,
      rejectUnauthorized: true,
      agent: false as const,
    };
    const request = originalRequest(
      guardedOptions,
      (response: IncomingMessage) => {
        if (
          response.statusCode &&
          response.statusCode >= 300 &&
          response.statusCode < 400
        )
          return;
        (callback as ((response: IncomingMessage) => void) | undefined)?.(
          response,
        );
      },
    );
    request.prependOnceListener("response", (response) => {
      if (
        response.statusCode &&
        response.statusCode >= 300 &&
        response.statusCode < 400
      ) {
        request.destroy(new Error("Socket redirects are forbidden"));
        response.destroy();
      }
    });
    return request;
  }) as typeof https.request;
  https.get = ((...args: unknown[]) => {
    const request = (
      https.request as (
        ...values: unknown[]
      ) => ReturnType<typeof https.request>
    )(...args);
    request.end();
    return request;
  }) as typeof https.get;
  return () => {
    globalThis.fetch = originalFetch;
    https.request = originalRequest;
    https.get = originalGet;
  };
}
