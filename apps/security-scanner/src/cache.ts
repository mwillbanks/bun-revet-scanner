import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { SEVERITIES, type Finding, type PackageInput } from "./adapter.ts";
export interface ScanCache {
  get(provider: string, pkg: PackageInput, now: number): Finding[] | undefined;
  put(
    provider: string,
    pkg: PackageInput,
    findings: Finding[],
    now: number,
    ttlSeconds: number,
  ): void;
  close(): void;
}
export class FindingCache implements ScanCache {
  private readonly db: Database;
  private pruned = false;
  constructor(
    filename = join(
      process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"),
      "bun-revet-scanner",
      "findings-v1.sqlite",
    ),
  ) {
    if (filename !== ":memory:")
      mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    this.db = new Database(filename, { create: true });
    this.db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=0; CREATE TABLE IF NOT EXISTS findings (key TEXT PRIMARY KEY, expires INTEGER NOT NULL, value TEXT NOT NULL)",
    );
  }
  get(provider: string, pkg: PackageInput, now: number): Finding[] | undefined {
    if (provider !== "osv" && provider !== "npm") return undefined;
    try {
      const row = this.db
        .query("SELECT value FROM findings WHERE key = ? AND expires > ?")
        .get(this.key(provider, pkg), now) as { value: string } | null;
      if (!row) return undefined;
      const value: unknown = JSON.parse(row.value);
      if (
        !Array.isArray(value) ||
        value.some(
          (item) =>
            !item ||
            typeof item !== "object" ||
            typeof item.id !== "string" ||
            typeof item.description !== "string" ||
            (item.url !== undefined && typeof item.url !== "string") ||
            (item.aliases !== undefined &&
              (!Array.isArray(item.aliases) ||
                item.aliases.some(
                  (alias: unknown) => typeof alias !== "string",
                ))) ||
            (item.level !== undefined &&
              item.level !== "fatal" &&
              item.level !== "warn") ||
            (item.severity !== undefined &&
              !SEVERITIES.includes(item.severity)) ||
            item.package?.name !== pkg.name ||
            item.package?.version !== pkg.version,
        )
      )
        return undefined;
      return value as Finding[];
    } catch {
      return undefined;
    }
  }
  put(
    provider: string,
    pkg: PackageInput,
    findings: Finding[],
    now: number,
    ttlSeconds: number,
  ): void {
    if ((provider !== "osv" && provider !== "npm") || ttlSeconds === 0) return;
    try {
      this.db
        .query(
          "INSERT OR REPLACE INTO findings (key, expires, value) VALUES (?, ?, ?)",
        )
        .run(
          this.key(provider, pkg),
          now + ttlSeconds * 1000,
          JSON.stringify(findings),
        );
      if (!this.pruned) {
        this.db
          .query(
            "DELETE FROM findings WHERE key IN (SELECT key FROM findings WHERE expires <= ? LIMIT 100)",
          )
          .run(now);
        this.pruned = true;
      }
    } catch {
      /* Cache failure never prevents a fresh scan. */
    }
  }
  private key(provider: string, pkg: PackageInput): string {
    return JSON.stringify([1, provider, pkg.name, pkg.version]);
  }
  close(): void {
    this.db.close();
  }
}
export function openCache(filename?: string): ScanCache | undefined {
  try {
    return new FindingCache(filename);
  } catch {
    return undefined;
  }
}
