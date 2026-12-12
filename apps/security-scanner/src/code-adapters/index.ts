import { betterleaks } from "./betterleaks.ts";
import { opengrep } from "./opengrep.ts";
import {
  bearer,
  codexSecurity,
  kingfisher,
  semgrep,
  trufflehog,
} from "./alternatives.ts";
import type { CodeScanAdapter } from "../code-adapter.ts";

const BUILTINS: Record<
  "secrets" | "code",
  Readonly<Record<string, CodeScanAdapter>>
> = {
  secrets: { betterleaks, kingfisher, trufflehog },
  code: { opengrep, semgrep, bearer, "codex-security": codexSecurity },
};

function isAdapter(value: unknown): value is CodeScanAdapter {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { scan?: unknown }).scan === "function"
  );
}

/**
 * Resolves the adapter for a built-in or a custom code-scan adapter.
 * Built-ins are scoped per kind and matched only against own registry keys, so names such as
 * `constructor` or a cross-kind built-in name never silently select one.
 * Custom adapters are loaded dynamically from the configured module path and
 * may export either a named `adapter` or a default export shaped like a
 * CodeScanAdapter. A configured module (custom adapter) takes precedence over
 * a built-in of the same name.
 */
export async function loadCodeAdapter(
  name: string,
  kind: "secrets" | "code",
  module?: string,
): Promise<CodeScanAdapter> {
  if (module) {
    const loaded = (await import(module)) as Record<string, unknown>;
    const candidate = loaded?.adapter ?? loaded?.default;
    if (!isAdapter(candidate))
      throw new Error(
        "Invalid code scan plugin: missing adapter export (named `adapter` or default export with a scan function)",
      );
    return candidate;
  }
  const registry = BUILTINS[kind];
  if (Object.hasOwn(registry, name)) return registry[name]!;
  throw new Error(
    `Unknown ${kind === "secrets" ? "secrets" : "code"} scan adapter: ${name}`,
  );
}
