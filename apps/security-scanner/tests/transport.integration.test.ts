import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecureFetch, installSocketGuards } from "../src/transport.ts";

function certificate(): { key: string; cert: string } {
  const directory = mkdtempSync(join(tmpdir(), "revet-tls-"));
  const key = join(directory, "key.pem");
  const cert = join(directory, "cert.pem");
  try {
    const result = Bun.spawnSync([
      "openssl",
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
      "-days",
      "1",
    ]);
    if (result.exitCode !== 0)
      throw new Error(
        `TLS fixture certificate generation failed: ${result.stderr.toString().trim()}`,
      );
    return { key: readFileSync(key, "utf8"), cert: readFileSync(cert, "utf8") };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
const pem = certificate();
function server(version: number) {
  return Bun.serve({
    hostname: "localhost",
    port: 0,
    tls: {
      ...pem,
      minVersion: version,
      maxVersion: version,
    } as unknown as Bun.TLSOptions,
    fetch: () => new Response("ok"),
  });
}
const nativeFetch = globalThis.fetch;
const trustedFetch = ((
  url: string | URL,
  init: RequestInit & { tls?: Record<string, unknown> },
) =>
  nativeFetch(url, {
    ...init,
    tls: { ...init.tls, ca: pem.cert },
  } as RequestInit)) as typeof fetch;
describe("TLS 1.3 transport floor", () => {
  test.each([0x0303, 0x0304])(
    "first-party and Socket guards enforce protocol %i",
    async (version) => {
      const fixture = server(version);
      const originalFetch = globalThis.fetch;
      const originalRequest = https.request;
      try {
        const firstParty = createSecureFetch(trustedFetch);
        if (version === 0x0303)
          await expect(
            firstParty(fixture.url, { signal: AbortSignal.timeout(3000) }),
          ).rejects.toThrow();
        else
          expect(
            await (
              await firstParty(fixture.url, {
                signal: AbortSignal.timeout(3000),
              })
            ).text(),
          ).toBe("ok");
        globalThis.fetch = trustedFetch;
        https.request = ((
          options: https.RequestOptions,
          callback: (response: import("node:http").IncomingMessage) => void,
        ) =>
          originalRequest(
            { ...options, ca: pem.cert },
            callback,
          )) as typeof https.request;
        const restore = installSocketGuards(["localhost"]);
        try {
          const free = () =>
            fetch(fixture.url, { signal: AbortSignal.timeout(3000) });
          const authenticated = () =>
            new Promise<void>((resolve, reject) => {
              const request = https.get(
                fixture.url,
                { signal: AbortSignal.timeout(3000) },
                (response) => {
                  response.resume();
                  response.once("end", resolve);
                },
              );
              request.once("error", reject);
            });
          if (version === 0x0303) {
            await expect(free()).rejects.toThrow();
            await expect(authenticated()).rejects.toThrow();
          } else {
            expect((await free()).status).toBe(200);
            await authenticated();
          }
        } finally {
          restore();
        }
      } finally {
        globalThis.fetch = originalFetch;
        https.request = originalRequest;
        fixture.stop(true);
      }
    },
  );
  test("rejects untrusted certificates for all transports", async () => {
    const fixture = server(0x0304);
    try {
      await expect(
        createSecureFetch()(fixture.url, { signal: AbortSignal.timeout(3000) }),
      ).rejects.toThrow();
      const restore = installSocketGuards(["localhost"]);
      try {
        await expect(
          fetch(fixture.url, { signal: AbortSignal.timeout(3000) }),
        ).rejects.toThrow();
        await expect(
          new Promise<void>((resolve, reject) => {
            const request = https.get(
              fixture.url,
              { signal: AbortSignal.timeout(3000) },
              (response) => {
                response.resume();
                response.once("end", resolve);
              },
            );
            request.once("error", reject);
          }),
        ).rejects.toThrow();
      } finally {
        restore();
      }
    } finally {
      fixture.stop(true);
    }
  });
});

describe("official Socket package", () => {
  const cases = ["success", "tls12", "certificate"] as const;
  for (const mode of ["free", "authenticated"]) {
    test.each(cases)(`proves ${mode} transport for %s`, async (scenario) => {
      let received = 0;
      const version = scenario === "tls12" ? 0x0303 : 0x0304;
      const fixture = Bun.serve({
        hostname: "localhost",
        port: 0,
        tls: {
          ...pem,
          minVersion: version,
          maxVersion: version,
        } as unknown as Bun.TLSOptions,
        fetch: () => {
          received++;
          return new Response(
            JSON.stringify({
              inputPurl: "pkg:npm/example@1.2.3",
              alerts: [
                {
                  type: "malware",
                  action: "error",
                  props: { description: "fixture detection" },
                },
              ],
            }) + "\n",
            {
              headers: { "Content-Type": "application/x-ndjson" },
            },
          );
        },
      });
      const source = `
        import https from "node:https";
        import { installSocketGuards } from ${JSON.stringify(new URL("../src/transport.ts", import.meta.url).href)};
        import { socket } from ${JSON.stringify(new URL("../src/providers/socket.ts", import.meta.url).href)};
        const noop=()=>{};
        console.log=console.info=console.warn=console.error=noop;
        const nativeFetch=globalThis.fetch;
        const nativeRequest=https.request;
        const endpoint=${JSON.stringify(fixture.url.href)};
        const ca=${JSON.stringify(pem.cert)};
        const trusted=${JSON.stringify(scenario !== "certificate")};
        const counts={fetch:0,https:0};
        const tlsFailure=(error)=>/TLS|SSL|CERT|EPROTO/i.test(String(error.code??"")+" "+String(error.message??""));
        Bun.env.XDG_DATA_HOME="/nonexistent-revet-integration-fixture";
        for(const key of ["SOCKET_API_TOKEN","SOCKET_API_KEY","SOCKET_CLI_API_TOKEN","SOCKET_CLI_API_KEY","SOCKET_SECURITY_API_TOKEN","SOCKET_SECURITY_API_KEY"]) delete Bun.env[key];
        if(${JSON.stringify(mode)}==="authenticated") Bun.env.SOCKET_API_TOKEN="fixture-token";
        globalThis.fetch=async (url,init)=>{
          counts.fetch++;
          try {
            return await nativeFetch(endpoint,{
              ...init,signal:AbortSignal.timeout(1500),
              tls:{...init?.tls,...(trusted?{ca}:{})},
            });
          } catch(error) {
            self.postMessage({kind:"rejected",transport:"fetch",counts,tlsRejected:tlsFailure(error)});
            throw error;
          }
        };
        https.request=(options,callback)=>{
          counts.https++;
          const request=nativeRequest(endpoint,{
            ...options,hostname:"localhost",servername:"localhost",
            port:new URL(endpoint).port,signal:AbortSignal.timeout(1500),
            ...(trusted?{ca}:{}),
          },callback);
          request.once("error",(error)=>self.postMessage({
            kind:"rejected",transport:"https",counts,tlsRejected:tlsFailure(error),
          }));
          return request;
        };
        const restore=installSocketGuards();
        try {
          const result=await socket.scan(
            [{name:"example",version:"1.2.3"}],
            {options:{},fetch:globalThis.fetch},new AbortController().signal,
          );
          self.postMessage({kind:"result",result,counts});
        } catch {self.postMessage({kind:"error",counts});}
        finally {restore();}
      `;
      const url = URL.createObjectURL(
        new Blob([source], { type: "text/javascript" }),
      );
      const worker = new Worker(url);
      const deadline = new AbortController();
      const onTimeout = () => deadline.abort();
      const timeout = AbortSignal.timeout(4000);
      timeout.addEventListener("abort", onTimeout, { once: true });
      try {
        const evidence = await new Promise<{
          kind: string;
          transport?: string;
          tlsRejected?: boolean;
          counts: { fetch: number; https: number };
          result?: { complete: boolean; findings: Array<{ level: string }> };
        }>((resolve, reject) => {
          worker.onmessage = (event) => resolve(event.data);
          worker.onerror = reject;
          deadline.signal.addEventListener(
            "abort",
            () => reject(new Error("Socket fixture did not settle")),
            { once: true },
          );
        });
        const transport = mode === "free" ? "fetch" : "https";
        expect(evidence.counts[transport]).toBeGreaterThan(0);
        const unused = mode === "free" ? "https" : "fetch";
        expect(evidence.counts[unused]).toBe(0);
        if (scenario === "success") {
          expect(evidence.kind).toBe("result");
          expect(evidence.result).toMatchObject({ complete: true });
          expect(evidence.result?.findings[0]?.level).toBe("fatal");
          expect(received).toBeGreaterThan(0);
        } else {
          expect(evidence).toMatchObject({
            kind: "rejected",
            transport,
            tlsRejected: true,
          });
          expect(received).toBe(0);
        }
      } finally {
        timeout.removeEventListener("abort", onTimeout);
        worker.terminate();
        URL.revokeObjectURL(url);
        fixture.stop(true);
      }
    });
  }
});
