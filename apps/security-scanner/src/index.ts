import { loadConfig, findProjectRoot } from "./config.ts";
import { scanPackages } from "./coordinator.ts";
export const scanner: Bun.Security.Scanner = {
  version: "1",
  async scan({ packages }) {
    return scanPackages(packages, await loadConfig(await findProjectRoot()));
  },
};
