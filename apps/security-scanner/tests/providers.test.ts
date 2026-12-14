import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import type { AdapterContext, SecureFetch } from "../src/adapter.ts";
import { npm } from "../src/providers/npm.ts";
import { osv } from "../src/providers/osv.ts";
import { json, record, severity } from "../src/providers/shared.ts";
import { socketFinding } from "../src/providers/socket.ts";
import {
  checkHttps,
  createSecureFetch,
  installSocketGuards,
} from "../src/transport.ts";

const packages: [{ name: string; version: string }] = [
  { name: "example", version: "1.2.3" },
];
const signal = new AbortController().signal;
function context(responses: unknown[]): AdapterContext {
  return {
    options: {},
    fetch: (async () => {
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return Response.json(response);
    }) as SecureFetch,
  };
}
describe("npm coverage and matching", () => {
  test("matches versions and preserves aliases", async () => {
    const result = await npm.scan(
      [...packages, { name: "example", version: "2.0.0" }],
      context([
        {
          example: [
            {
              id: 7,
              title: "affected",
              severity: "HIGH",
              vulnerable_versions: "<2.0.0",
              cves: ["CVE-1", 42],
              url: "https://advisory.test/7",
            },
          ],
        },
      ]),
      signal,
    );
    expect(result.complete).toBe(true);
    expect(result.findings).toEqual([
      {
        package: packages[0],
        id: "7",
        aliases: ["CVE-1"],
        severity: "high",
        description: "affected",
        url: "https://advisory.test/7",
      },
    ]);
  });
  test.each([[], { other: [] }, { example: {} }, { example: [{}] }])(
    "rejects malformed payload %j",
    async (payload) => {
      expect(
        (await npm.scan(packages, context([payload]), signal)).complete,
      ).toBe(false);
    },
  );
  test("handles empty clean response and upstream failure", async () => {
    expect(await npm.scan(packages, context([{}]), signal)).toEqual({
      findings: [],
      complete: true,
    });
    expect(
      await npm.scan(packages, context([new Error("secret")]), signal),
    ).toEqual({ findings: [], complete: false });
  });
});
describe("OSV complete and incomplete knowledge", () => {
  test("paginates affected inputs and enriches explicit aliases", async () => {
    const responses = [
      { results: [{ vulns: [{ id: "GHSA-1" }], next_page_token: "second" }] },
      {
        id: "GHSA-1",
        summary: "problem",
        aliases: ["CVE-1", 42],
        database_specific: { severity: "HIGH" },
      },
      { results: [{ vulns: [{ id: "MAL-1" }] }] },
      { id: "MAL-1" },
    ];
    const result = await osv.scan(packages, context(responses), signal);
    expect(result.complete).toBe(true);
    expect(
      result.findings.map((finding) => [finding.id, finding.severity]),
    ).toEqual([
      ["GHSA-1", "high"],
      ["MAL-1", "malware"],
    ]);
    expect(result.findings[0]!.aliases).toEqual(["CVE-1"]);
  });
  test.each([
    ["unavailable", new Error("offline")],
    ["for another advisory", { id: "other", summary: "Wrong advisory" }],
  ])("retains the known advisory when detail is %s", async (_label, detail) => {
    const result = await osv.scan(
      packages,
      context([{ results: [{ vulns: [{ id: "GHSA-1" }] }] }, detail]),
      signal,
    );
    expect(result.complete).toBe(false);
    expect(result.findings).toMatchObject([
      { id: "GHSA-1", description: "GHSA-1", severity: "unknown" },
    ]);
  });
  test("deduplicates paginated IDs", async () => {
    const result = await osv.scan(
      packages,
      context([
        { results: [{ vulns: [{ id: "X" }], next_page_token: "two" }] },
        { id: "X" },
        { results: [{ vulns: [{ id: "X" }] }] },
      ]),
      signal,
    );
    expect(result.findings).toHaveLength(1);
    expect(result.complete).toBe(true);
  });
  test.each([
    {},
    { results: [] },
    { results: [{ vulns: {} }] },
    { results: [{ vulns: [{ id: "../escape" }] }] },
    { results: [{ next_page_token: 42 }] },
  ])("rejects invalid response %j", async (payload) => {
    expect(
      (await osv.scan(packages, context([payload]), signal)).complete,
    ).toBe(false);
  });
  test("rejects repeated pagination even with valid advisory details", async () => {
    const result = await osv.scan(
      packages,
      context([
        { results: [{ vulns: [{ id: "X" }], next_page_token: "same" }] },
        { id: "X", summary: "Known advisory" },
        { results: [{ next_page_token: "same" }] },
        { results: [{}] },
      ]),
      signal,
    );
    expect(result.complete).toBe(false);
    expect(result.findings).toMatchObject([
      { id: "X", description: "Known advisory" },
    ]);
  });
});
describe("Socket decisions", () => {
  test("preserves official dispositions and scoped identity", () => {
    const advisory = {
      package: "pkg:npm/%40scope/name@1.2.3",
      level: "fatal" as const,
      url: "https://socket.dev/",
      description: "blocked",
    };
    expect(
      socketFinding(advisory, [{ name: "@scope/name", version: "1.2.3" }]),
    ).toMatchObject({
      package: { name: "@scope/name", version: "1.2.3" },
      level: "fatal",
      description: "blocked",
    });
    expect(
      socketFinding(
        { package: "example", level: "warn", url: null, description: null },
        packages,
      ).description,
    ).toBe("Socket security advisory");
    expect(() =>
      socketFinding({ ...advisory, package: "other" }, packages),
    ).toThrow("Invalid Socket advisory");
  });
});
describe("transport boundaries", () => {
  test("forces native TLS and redirects independent of caller options", async () => {
    let seen: RequestInit | undefined;
    const fetcher = ((_input: unknown, init?: RequestInit) => {
      seen = init;
      return Promise.resolve(new Response("ok"));
    }) as unknown as typeof fetch;
    const guarded = createSecureFetch(fetcher, ["example.test"]);
    const callerRejectUnauthorized = Boolean(0);
    await guarded("https://example.test/path", {
      redirect: "follow",
      tls: { minVersion: 0x0303, rejectUnauthorized: callerRejectUnauthorized },
    } as RequestInit);
    expect(seen).toMatchObject({
      redirect: "error",
      tls: { minVersion: 0x0304, rejectUnauthorized: true },
    });
    await expect(guarded("http://example.test")).rejects.toThrow(
      "approved HTTPS",
    );
    const credentialedUrl = new URL("https://example.test");
    credentialedUrl.username = "user";
    credentialedUrl.password = "pass";
    expect(() => checkHttps(credentialedUrl.href)).toThrow();
    expect(() => checkHttps("https://other.test", ["example.test"])).toThrow();
  });
  test("guards both Socket transports and restores globals", async () => {
    const originalFetch = globalThis.fetch;
    const originalRequest = https.request;
    let options: unknown;
    let responseCallback: ((response: IncomingMessage) => void) | undefined;
    const request = new EventEmitter() as ReturnType<typeof https.request>;
    let ended = false;
    let destroyed = false;
    request.end = (() => {
      ended = true;
      return request;
    }) as typeof request.end;
    request.destroy = (() => {
      destroyed = true;
      return request;
    }) as typeof request.destroy;
    https.request = ((
      value: unknown,
      callback?: (response: IncomingMessage) => void,
    ) => {
      options = value;
      responseCallback = callback;
      return request;
    }) as typeof https.request;
    globalThis.fetch = (() =>
      Promise.resolve(new Response("ok"))) as unknown as typeof fetch;
    const restore = installSocketGuards(["example.test"]);
    try {
      await expect(fetch("https://example.test")).resolves.toBeInstanceOf(
        Response,
      );
      expect(() => fetch(new Request("https://example.test"))).toThrow(
        "unsupported",
      );
      expect(() =>
        https.request({ hostname: "example.test", agent: true }),
      ).toThrow("overrides");
      for (const key of [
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
      ]) {
        expect(() =>
          https.request({ hostname: "example.test", [key]: "override" }),
        ).toThrow("overrides");
      }
      https.get(new URL("https://example.test/path"));
      expect(options).toMatchObject({
        hostname: "example.test",
        servername: "example.test",
        path: "/path",
        minVersion: "TLSv1.3",
        rejectUnauthorized: true,
        agent: false,
      });
      expect(ended).toBe(true);
      let responseDestroyed = false;
      request.emit("response", {
        statusCode: 302,
        destroy: () => {
          responseDestroyed = true;
        },
      });
      expect(destroyed && responseDestroyed).toBe(true);
      https.request({
        protocol: "https:",
        hostname: "example.test",
        path: "/next",
      });
      expect(options).toMatchObject({ path: "/next" });
      responseCallback?.({
        statusCode: 200,
      } as IncomingMessage);
      let callbackRan = false;
      https.request({ hostname: "example.test" }, () => {
        callbackRan = true;
      });
      responseCallback?.({
        statusCode: 302,
      } as IncomingMessage);
      expect(callbackRan).toBe(false);
      responseCallback?.({
        statusCode: 200,
      } as IncomingMessage);
      expect(callbackRan).toBe(true);
      request.emit("response", { statusCode: 200 });
    } finally {
      restore();
      globalThis.fetch = originalFetch;
      https.request = originalRequest;
    }
  });
});
describe("bounded response decoding", () => {
  test("rejects upstream status, empty body, invalid JSON and size", async () => {
    for (const response of [
      new Response("denied", { status: 503 }),
      new Response(null),
      new Response("{"),
      new Response("x".repeat(2_000_001)),
    ]) {
      await expect(
        json(
          { options: {}, fetch: async () => response },
          "https://example.test",
          signal,
        ),
      ).rejects.toThrow();
    }
  });
  test("recognizes objects and supported severity values", () => {
    expect(record(null)).toBe(false);
    expect(record([])).toBe(false);
    expect(record({})).toBe(true);
    expect(severity(42)).toBe("unknown");
    expect(severity("LOW")).toBe("low");
    expect(severity("not-severity")).toBe("unknown");
  });
});
