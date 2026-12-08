import type { Adapter, Finding, PackageInput } from "../adapter.ts";
import { json, record, severity } from "./shared.ts";

export const osv: Adapter = {
  async scan(packages, context, signal) {
    const findings: Finding[] = [];
    let complete = true;
    let pending = packages.map((pkg) => ({
      pkg,
      token: undefined as string | undefined,
    }));
    const seen = new Set<string>();
    try {
      while (pending.length) {
        const result = await json(
          context,
          "https://api.osv.dev/v1/querybatch",
          signal,
          {
            queries: pending.map(({ pkg, token }) => ({
              package: { name: pkg.name, ecosystem: "npm" },
              version: pkg.version,
              ...(token ? { page_token: token } : {}),
            })),
          },
        );
        if (
          !record(result) ||
          !Array.isArray(result.results) ||
          result.results.length !== pending.length
        )
          throw new Error("Invalid OSV response");
        const next: typeof pending = [];
        for (let index = 0; index < pending.length; index++) {
          const input = pending[index]!;
          const item: unknown = result.results[index];
          if (
            !record(item) ||
            (item.vulns !== undefined && !Array.isArray(item.vulns))
          )
            throw new Error("Invalid OSV item");
          for (const entry of (item.vulns ?? []) as unknown[]) {
            if (
              !record(entry) ||
              typeof entry.id !== "string" ||
              !/^[A-Za-z0-9._-]+$/.test(entry.id)
            )
              throw new Error("Invalid OSV identifier");
            const key = `${input.pkg.name}@${input.pkg.version}:${entry.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            findings.push(await enrich(input.pkg, entry.id));
          }
          if (item.next_page_token !== undefined) {
            if (
              typeof item.next_page_token !== "string" ||
              !item.next_page_token ||
              input.token === item.next_page_token ||
              seen.has(
                `page:${input.pkg.name}@${input.pkg.version}:${item.next_page_token}`,
              )
            )
              throw new Error("Invalid OSV pagination");
            seen.add(
              `page:${input.pkg.name}@${input.pkg.version}:${item.next_page_token}`,
            );
            next.push({ pkg: input.pkg, token: item.next_page_token });
          }
        }
        pending = next;
      }
    } catch {
      complete = false;
    }
    return { findings, complete };
    async function enrich(pkg: PackageInput, id: string): Promise<Finding> {
      const base: Finding = {
        package: pkg,
        id,
        severity: id.startsWith("MAL-") ? "malware" : "unknown",
        description: id,
        url: `https://osv.dev/vulnerability/${id}`,
      };
      try {
        const detail = await json(
          context,
          `https://api.osv.dev/v1/vulns/${id}`,
          signal,
        );
        if (!record(detail) || detail.id !== id)
          throw new Error("Invalid OSV detail");
        const database = record(detail.database_specific)
          ? detail.database_specific
          : {};
        return {
          ...base,
          description: typeof detail.summary === "string" ? detail.summary : id,
          aliases: Array.isArray(detail.aliases)
            ? detail.aliases.filter(
                (alias): alias is string => typeof alias === "string",
              )
            : [],
          severity: id.startsWith("MAL-")
            ? "malware"
            : severity(database.severity),
        };
      } catch {
        complete = false;
        return base;
      }
    }
  },
};
