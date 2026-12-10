import { betterleaks } from "./betterleaks.ts";
import { opengrep } from "./opengrep.ts";
import type { CodeScanAdapter } from "../code-adapter.ts";

const BUILTINS: Record<string, CodeScanAdapter> = {
  betterleaks,
  opengrep,
};

/**
 * Resolves the adapter for a built-in or a custom code-scan adapter.
 * Custom adapters are loaded dynamically from the configured module path and
 * must export an `adapter` object shaped like a CodeScanAdapter.
 */
export async function loadCodeAdapter(
  name: string,
  kind: "secrets" | "code",
  module?: string,
): Promise<CodeScanAdapter> {
  if (BUILTINS[name]) return BUILTINS[name];
  if (module) {
    const loaded = (await import(module)) as { adapter?: CodeScanAdapter };
    if (!loaded?.adapter || typeof loaded.adapter.scan !== "function")
      throw new Error("Invalid code scan plugin: missing adapter export");
    return loaded.adapter;
  }
  throw new Error(
    `Unknown ${kind === "secrets" ? "secrets" : "code"} scan adapter: ${name}`,
  );
}
