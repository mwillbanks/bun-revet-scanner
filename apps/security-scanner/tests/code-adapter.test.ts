import { describe, expect, test } from "bun:test";
import { normalizeSeverity } from "../src/code-adapter.ts";

describe("normalizeSeverity", () => {
  test("maps BLOCKER/CRITICAL/HIGH/MEDIUM/LOW/UNKNOWN to severities", () => {
    expect(normalizeSeverity("BLOCKER")).toBe("malware");
    expect(normalizeSeverity("CRITICAL")).toBe("critical");
    expect(normalizeSeverity("HIGH")).toBe("high");
    expect(normalizeSeverity("MEDIUM")).toBe("medium");
    expect(normalizeSeverity("LOW")).toBe("low");
    expect(normalizeSeverity("UNKNOWN")).toBe("unknown");
  });

  test("maps malware-class names and mixed case", () => {
    expect(normalizeSeverity("MALWARE")).toBe("malware");
    expect(normalizeSeverity("critical")).toBe("critical");
    expect(normalizeSeverity("High")).toBe("high");
  });

  test("null, non-strings, and unknown values become unknown", () => {
    expect(normalizeSeverity(null)).toBe("unknown");
    expect(normalizeSeverity(undefined)).toBe("unknown");
    expect(normalizeSeverity(42)).toBe("unknown");
    expect(normalizeSeverity("SEVERE")).toBe("unknown");
  });
});
