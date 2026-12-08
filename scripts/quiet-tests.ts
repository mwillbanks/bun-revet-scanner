import { afterAll, beforeAll, spyOn } from "bun:test";

const noop = () => {};
const methods = ["log", "info", "warn", "error"] as const;
const spies: Array<{ mockRestore(): void }> = [];

beforeAll(() => {
  for (const method of methods)
    spies.push(spyOn(console, method).mockImplementation(noop));
});

afterAll(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});
