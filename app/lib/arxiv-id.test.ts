import { describe, expect, it } from "vitest";
import { extractArxivId } from "./arxiv-id";

describe("extractArxivId", () => {
  it("extracts the id from an abs URL with a version suffix", () => {
    expect(extractArxivId("http://arxiv.org/abs/2201.00978v1")).toBe("2201.00978");
  });

  it("extracts the id from an abs URL without a version suffix", () => {
    expect(extractArxivId("https://arxiv.org/abs/1706.03762")).toBe("1706.03762");
  });

  it("returns null for a URL without an abs path", () => {
    expect(extractArxivId("https://arxiv.org/pdf/1706.03762")).toBeNull();
  });

  it("returns null for a completely unrelated string", () => {
    expect(extractArxivId("not a url")).toBeNull();
  });
});
