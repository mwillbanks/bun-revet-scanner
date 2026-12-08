import type { Adapter } from "../../src/adapter.ts";
export const adapter: Adapter = {
  async scan(packages) {
    return {
      complete: true,
      findings: packages.map((pkg) => ({
        package: pkg,
        id: "FIXTURE",
        severity: "high",
        description: "Local worker fixture",
      })),
    };
  },
};
