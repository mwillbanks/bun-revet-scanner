import type { Adapter, Finding, PackageInput } from "../adapter.ts";

export function socketFinding(
  advisory: Bun.Security.Advisory,
  packages: PackageInput[],
): Finding {
  const match = /^pkg:npm\/(.+)@([^?]+)$/.exec(advisory.package);
  const name = match ? decodeURIComponent(match[1]!) : advisory.package;
  const version = match ? decodeURIComponent(match[2]!) : undefined;
  const pkg = packages.find(
    (pkg) =>
      pkg.name === name && (version === undefined || pkg.version === version),
  );
  if (!pkg || !["fatal", "warn"].includes(advisory.level))
    throw new Error("Invalid Socket advisory");
  const description = advisory.description ?? "Socket security advisory";
  const id =
    "SOCKET-" +
    new Bun.CryptoHasher("sha256")
      .update(description + (advisory.url ?? "") + advisory.level)
      .digest("hex");
  return {
    package: pkg,
    id,
    level: advisory.level,
    description,
    ...(advisory.url ? { url: advisory.url } : {}),
  };
}
export function createSocket(
  loadScanner?: () => Promise<Bun.Security.Scanner>,
): Adapter {
  return {
    async scan(packages) {
      const scanner = loadScanner
        ? await loadScanner()
        : (await import("@socketsecurity/bun-security-scanner")).scanner;
      const advisories = await scanner.scan({
        packages: packages.map((pkg) => ({
          ...pkg,
          tarball: "",
          requestedRange: pkg.version,
        })),
      });
      const findings: Finding[] = [];
      let complete = true;
      for (const advisory of advisories) {
        try {
          findings.push(socketFinding(advisory, packages));
        } catch {
          complete = false;
        }
      }
      return { findings, complete };
    },
  };
}
export const socket = createSocket();
