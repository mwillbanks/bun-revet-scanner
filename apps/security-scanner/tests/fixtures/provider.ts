import type { Adapter } from "../../src/adapter.ts";
export const adapter: Adapter = {
  async scan(_packages, context) {
    return { findings: [], complete: context.options.complete !== false };
  },
};
