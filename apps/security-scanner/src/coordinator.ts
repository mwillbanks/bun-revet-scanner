import type {
  BatchResult,
  Finding,
  PackageInput,
  Severity,
  WorkerRequest,
} from "./adapter.ts";
import { openCache, type ScanCache } from "./cache.ts";
import {
  enabledProviders,
  sourceCount,
  SECRET_SERVICE,
  type ProviderConfig,
  type ScannerConfig,
} from "./config.ts";
import { WorkerRunner, type BatchRunner } from "./runner.ts";
import { exportTelemetry, type ScanMetrics } from "./telemetry.ts";
import {
  filterDependencyIgnores,
  type SuppressedDependencyFinding,
} from "./ignores.ts";
import { secureFetch } from "./transport.ts";
export { filterDependencyIgnores } from "./ignores.ts";
export type { SuppressedDependencyFinding } from "./ignores.ts";

export interface Clock {
  now(): number;
  schedule(callback: () => void, milliseconds: number): () => void;
}
export const systemClock: Clock = {
  now: () => Date.now(),
  schedule(callback, milliseconds) {
    const timer = setTimeout(callback, milliseconds);
    return () => clearTimeout(timer);
  },
};
export interface ScanDependencies {
  clock?: Clock;
  verify?: (pkg: PackageInput, signal: AbortSignal) => Promise<boolean>;
  runner?: BatchRunner;
  cache?: ScanCache | null;
  diagnostic?: (message: string) => void;
  secret?: (name: string) => Promise<string | null>;
  telemetry?: typeof exportTelemetry;
  onSuppressedFindings?: (suppressed: SuppressedDependencyFinding[]) => void;
}
export interface ResolvedInput extends PackageInput {
  tarball?: string;
  requestedRange?: string;
}
function packageKey(pkg: PackageInput): string {
  return JSON.stringify([pkg.name, pkg.version]);
}
export function isPublicNpmPackage(pkg: ResolvedInput): boolean {
  if (
    !/^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(pkg.name) ||
    !Bun.semver.satisfies(pkg.version, pkg.version)
  )
    return false;
  try {
    const url = new URL(pkg.tarball ?? "");
    const filename = pkg.name.slice(pkg.name.lastIndexOf("/") + 1);
    return (
      url.protocol === "https:" &&
      url.hostname === "registry.npmjs.org" &&
      !url.port &&
      !url.username &&
      !url.password &&
      decodeURIComponent(url.pathname) ===
        `/${pkg.name}/-/${filename}-${pkg.version}.tgz`
    );
  } catch {
    return false;
  }
}
const severityRank: Record<Severity, number> = {
  low: 0,
  unknown: 1,
  medium: 2,
  high: 3,
  critical: 4,
  malware: 5,
};
export function deduplicateFindings(findings: Finding[]): Finding[] {
  const groups: Finding[] = [];
  for (const finding of findings) {
    const ids = new Set([finding.id, ...(finding.aliases ?? [])]);
    const matching = groups.filter(
      (item) =>
        packageKey(item.package) === packageKey(finding.package) &&
        [item.id, ...(item.aliases ?? [])].some((id) => ids.has(id)),
    );
    let result: Finding = {
      ...finding,
      aliases: [...ids].filter((id) => id !== finding.id),
    };
    for (const item of matching) {
      groups.splice(groups.indexOf(item), 1);
      const allIds = [
        ...new Set([
          result.id,
          ...(result.aliases ?? []),
          item.id,
          ...(item.aliases ?? []),
        ]),
      ].sort();
      const rankDifference =
        severityRank[item.severity ?? "unknown"] -
        severityRank[result.severity ?? "unknown"];
      const tieDifference = JSON.stringify([
        item.description,
        item.url ?? "",
        item.id,
      ]).localeCompare(
        JSON.stringify([result.description, result.url ?? "", result.id]),
      );
      const stronger =
        rankDifference > 0 || (rankDifference === 0 && tieDifference < 0)
          ? item
          : result;
      const fatal = item.level === "fatal" || result.level === "fatal";
      const warn = item.level === "warn" || result.level === "warn";
      result = { ...stronger, id: allIds[0]!, aliases: allIds.slice(1) };
      if (fatal) result.level = "fatal";
      else if (warn) result.level = "warn";
    }
    groups.push(result);
  }
  return groups.sort(
    (a, b) =>
      packageKey(a.package).localeCompare(packageKey(b.package)) ||
      a.id.localeCompare(b.id),
  );
}
export function findingsToAdvisories(
  findings: Finding[],
  config: ScannerConfig,
): Bun.Security.Advisory[] {
  return deduplicateFindings(findings).flatMap((finding) => {
    const severity = finding.severity ?? "unknown";
    const level =
      finding.level === "fatal" ||
      config.policy.fatal_severities.includes(severity)
        ? "fatal"
        : finding.level === "warn" ||
            config.policy.warn_severities.includes(severity)
          ? "warn"
          : undefined;
    return level
      ? [
          {
            level,
            package: finding.package.name,
            description: `${finding.id}: ${finding.description}`,
            url: finding.url ?? null,
          },
        ]
      : [];
  });
}
function providerConfig(config: ScannerConfig, name: string): ProviderConfig {
  if (
    name === "socket" ||
    name === "osv" ||
    name === "npm" ||
    name === "bun-audit"
  )
    return config.adapters[name];
  return config.adapters.custom.find((item) => item.name === name)!;
}
function cancelled<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(new Error("Scan cancelled"));
    };
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}
export async function scanPackages(
  inputs: ResolvedInput[],
  config: ScannerConfig,
  dependencies: ScanDependencies = {},
): Promise<Bun.Security.Advisory[]> {
  if (!inputs.length) return [];
  const clock = dependencies.clock ?? systemClock;
  const started = clock.now();
  const runner = dependencies.runner ?? new WorkerRunner(config.max_workers);
  const cache =
    dependencies.cache === undefined ? openCache() : dependencies.cache;
  const diagnostic =
    dependencies.diagnostic ?? ((message) => console.error(message));
  const secret =
    dependencies.secret ??
    ((name) => Bun.secrets.get({ service: SECRET_SERVICE, name }));
  const eligible = inputs.filter(isPublicNpmPackage);
  const candidates = [
    ...new Map(
      eligible.map((pkg) => [
        packageKey(pkg),
        { name: pkg.name, version: pkg.version },
      ]),
    ).values(),
  ];
  const verify =
    dependencies.verify ??
    (async (pkg: PackageInput, signal: AbortSignal) => {
      const filename = pkg.name.slice(pkg.name.lastIndexOf("/") + 1);
      const response = await secureFetch(
        `https://registry.npmjs.org/${pkg.name}/-/${filename}-${pkg.version}.tgz`,
        { method: "HEAD", credentials: "omit", signal },
      );
      return response.ok;
    });
  const packages: PackageInput[] = [];
  const pendingVerification = [...candidates];
  // Verification (one registry HEAD per package) runs on its own budget so
  // it cannot consume the provider deadline; the provider deadline starts
  // only after verification settles. The two worker pools therefore run
  // sequentially, never concurrently, so both may default to host
  // parallelism without oversubscribing the machine.
  const verifyStop = new AbortController();
  const cancelVerifyDeadline = clock.schedule(
    () => verifyStop.abort(),
    config.verification_timeout_ms,
  );
  try {
    await Promise.all(
      Array.from(
        {
          length: Math.min(config.verification_workers, candidates.length),
        },
        async () => {
          while (pendingVerification.length && !verifyStop.signal.aborted) {
            const pkg = pendingVerification.shift()!;
            try {
              if (
                await cancelled(
                  verify(pkg, verifyStop.signal),
                  verifyStop.signal,
                )
              )
                packages.push(pkg);
            } catch {
              /* Unverified packages never leave for advisory providers. */
            }
          }
        },
      ),
    );
  } finally {
    cancelVerifyDeadline();
  }
  packages.sort((a, b) => packageKey(a).localeCompare(packageKey(b)));
  const deadline = clock.now() + config.global_timeout_ms;
  const stop = new AbortController();
  const cancelDeadline = clock.schedule(
    () => stop.abort(),
    config.global_timeout_ms,
  );
  const findings: Finding[] = [];
  const metrics: ScanMetrics = {
    durationMs: 0,
    timestampMs: started,
    providerCount: 0,
    completedProviders: 0,
    cacheHits: 0,
  };
  const complete = new Map<string, boolean>();
  async function runProvider(name: string, budget: number): Promise<boolean> {
    if (complete.has(name)) return complete.get(name)!;
    const options = providerConfig(config, name);
    metrics.providerCount++;
    const abort = new AbortController();
    const relay = () => abort.abort();
    stop.signal.addEventListener("abort", relay, { once: true });
    const timeout = Math.max(0, Math.min(options.timeout_ms, budget));
    const providerDeadline = Math.min(deadline, clock.now() + timeout);
    const cancelTimeout = clock.schedule(relay, timeout);
    let successful = true;
    try {
      const uncached = packages.filter((pkg) => {
        const cached = cache?.get(name, pkg, clock.now());
        if (cached === undefined) return true;
        findings.push(...cached);
        metrics.cacheHits++;
        return false;
      });
      const token =
        name === "socket" && options.secret_key
          ? await cancelled(secret(options.secret_key), abort.signal)
          : undefined;
      const batches: PackageInput[][] = [];
      for (let index = 0; index < uncached.length; index += options.batch_size)
        batches.push(uncached.slice(index, index + options.batch_size));
      await Promise.all(
        batches.map(async (batch) => {
          const request: Omit<WorkerRequest, "id"> = {
            provider: name,
            packages: batch,
            deadlineMs: providerDeadline,
          };
          if (token) request.socketToken = token;
          const plugin = config.adapters.custom.find(
            (item) => item.name === name,
          );
          if (plugin)
            request.plugin = { module: plugin.module, options: plugin.options };
          let result: BatchResult | undefined;
          for (let attempt = 0; attempt <= options.retries; attempt++) {
            if (abort.signal.aborted || stop.signal.aborted) break;
            try {
              result = await cancelled(
                runner.run(request, abort.signal),
                abort.signal,
              );
              findings.push(...result.findings);
              if (result.complete) break;
            } catch {
              /* Retry only inside the provider deadline. */
            }
          }
          if (!result?.complete) {
            successful = false;
            return;
          }
          for (const pkg of batch)
            cache?.put(
              name,
              pkg,
              result.findings.filter(
                (item) => packageKey(item.package) === packageKey(pkg),
              ),
              clock.now(),
              config.cache_ttl_seconds,
            );
        }),
      );
    } catch {
      successful = false;
    } finally {
      cancelTimeout();
      stop.signal.removeEventListener("abort", relay);
    }
    successful = successful && !abort.signal.aborted && !stop.signal.aborted;
    complete.set(name, successful);
    if (successful) metrics.completedProviders++;
    return successful;
  }
  let satisfied = false;
  try {
    if (packages.length && config.policy.mode === "fallback-tree") {
      let stage = config.policy.tree[0];
      const visited = new Set<string>();
      while (stage && !stop.signal.aborted) {
        visited.add(stage.id);
        const remainingStages = config.policy.tree.length - visited.size;
        const budget = Math.max(
          1,
          deadline -
            clock.now() -
            remainingStages *
              Math.min(
                1000,
                config.global_timeout_ms / config.policy.tree.length,
              ),
        );
        const results = await Promise.all(
          stage.adapters.map((name) => runProvider(name, budget)),
        );
        satisfied =
          stage.require === "all"
            ? results.every(Boolean)
            : results.some(Boolean);
        if (satisfied || stage.on_failure === "apply_fail_mode") break;
        const next = stage.on_failure.slice("fallback_to:".length);
        stage = config.policy.tree.find((item) => item.id === next);
      }
    } else if (packages.length) {
      const providers = enabledProviders(config);
      const results = await Promise.all(
        providers.map((name) => runProvider(name, deadline - clock.now())),
      );
      const count = results.filter(Boolean).length;
      satisfied =
        config.policy.mode === "all-required"
          ? count === results.length
          : config.policy.mode === "quorum"
            ? sourceCount(providers.filter((_, i) => results[i])) >=
              config.policy.quorum_min
            : count > 0;
    }
    satisfied =
      satisfied &&
      eligible.length === inputs.length &&
      packages.length === candidates.length;
    const filtered = filterDependencyIgnores(
      findings,
      config.dependency_ignores,
    );
    if (filtered.suppressed.length) {
      dependencies.onSuppressedFindings?.(filtered.suppressed);
      diagnostic(
        `Bun Revet Scanner: suppressed ${filtered.suppressed.length} dependency finding(s) matching dependency_ignores.`,
      );
    }
    const advisories = findingsToAdvisories(filtered.findings, config);
    if (!satisfied) {
      if (config.fail_mode === "closed")
        advisories.push({
          level: "fatal",
          package: inputs[0]!.name,
          description:
            "Bun Revet Scanner could not establish the required provider coverage.",
          url: null,
        });
      else
        diagnostic(
          "Bun Revet Scanner: required provider coverage unavailable; continuing in fail-open mode.",
        );
    }
    metrics.timestampMs = clock.now();
    metrics.durationMs = Math.max(0, metrics.timestampMs - started);
    const remaining = Math.min(500, deadline - clock.now());
    if (config.telemetry.enabled && remaining > 0 && !stop.signal.aborted) {
      const telemetryStop = new AbortController();
      const cancel = clock.schedule(() => telemetryStop.abort(), remaining);
      const relay = () => telemetryStop.abort();
      stop.signal.addEventListener("abort", relay, { once: true });
      try {
        const headers: Record<string, string> = {};
        for (const [name, value] of Object.entries(config.telemetry.headers))
          headers[name] = value.startsWith("secret://")
            ? ((await cancelled(
                secret(value.slice(9)),
                telemetryStop.signal,
              )) ?? "")
            : value;
        await cancelled(
          (dependencies.telemetry ?? exportTelemetry)(
            config.telemetry,
            metrics,
            telemetryStop.signal,
            headers,
          ),
          telemetryStop.signal,
        );
      } catch {
        /* Telemetry is best effort. */
      } finally {
        cancel();
        stop.signal.removeEventListener("abort", relay);
      }
    }
    return advisories;
  } finally {
    stop.abort();
    cancelDeadline();
    runner.close();
    cache?.close();
  }
}
