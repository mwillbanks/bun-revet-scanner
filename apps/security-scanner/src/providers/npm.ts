import type { Adapter, Finding } from "../adapter.ts";
import { json, record, severity } from "./shared.ts";

export const npm: Adapter = {
  async scan(packages, context, signal) {
    const findings: Finding[] = [];
    try {
      const payload: Record<string, string[]> = Object.create(null);
      for (const pkg of packages) (payload[pkg.name] ??= []).push(pkg.version);
      const result = await json(
        context,
        "https://registry.npmjs.org/-/npm/v1/security/advisories/bulk",
        signal,
        payload,
      );
      if (!record(result)) throw new Error("Invalid npm response");
      for (const [name, advisories] of Object.entries(result)) {
        if (
          !packages.some((pkg) => pkg.name === name) ||
          !Array.isArray(advisories)
        )
          throw new Error("Unexpected npm package");
        for (const advisory of advisories) {
          if (
            !record(advisory) ||
            typeof advisory.vulnerable_versions !== "string" ||
            typeof advisory.title !== "string" ||
            !(
              typeof advisory.id === "number" || typeof advisory.id === "string"
            )
          )
            throw new Error("Invalid npm advisory");
          for (const pkg of packages.filter((pkg) => pkg.name === name)) {
            if (
              !Bun.semver.satisfies(pkg.version, advisory.vulnerable_versions)
            )
              continue;
            const aliases = Array.isArray(advisory.cves)
              ? advisory.cves.filter(
                  (value): value is string => typeof value === "string",
                )
              : [];
            findings.push({
              package: pkg,
              id: String(advisory.id),
              aliases,
              severity: severity(advisory.severity),
              description: advisory.title,
              ...(typeof advisory.url === "string"
                ? { url: advisory.url }
                : {}),
            });
          }
        }
      }
      return { findings, complete: true };
    } catch {
      return { findings, complete: false };
    }
  },
};
