import { describe, expect, it } from "vitest";
import { ALLOWED_LIMITS, DEFAULT_LIMIT, parseLimit } from "./related-papers-limit";

describe("parseLimit", () => {
  it("accepts an allowed value", () => {
    for (const limit of ALLOWED_LIMITS) {
      expect(parseLimit(String(limit))).toBe(limit);
    }
  });

  it("falls back to the default for a disallowed value", () => {
    expect(parseLimit("999")).toBe(DEFAULT_LIMIT);
  });

  it("falls back to the default for null", () => {
    expect(parseLimit(null)).toBe(DEFAULT_LIMIT);
  });

  it("falls back to the default for a non-numeric value", () => {
    expect(parseLimit("abc")).toBe(DEFAULT_LIMIT);
  });
});
