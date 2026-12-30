import { describe, expect, it } from "vitest";
import { extractArxivId, parseArxivInput } from "./arxiv-id";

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

describe("parseArxivInput", () => {
  it.each([
    ["2201.00978", "2201.00978"],
    ["2201.00978v2", "2201.00978"],
    ["  arXiv:1706.03762 ", "1706.03762"],
    ["https://arxiv.org/abs/2201.00978v1", "2201.00978"],
    ["https://arxiv.org/pdf/2201.00978v1.pdf", "2201.00978"],
    ["https://arxiv.org/pdf/2201.00978", "2201.00978"],
    ["https://arxiv.org/html/2401.12345v3", "2401.12345"],
    ["https://arxiv.org/abs/2201.00978?context=cs", "2201.00978"],
    ["https://arxiv.org/abs/hep-th/9901001", "hep-th/9901001"],
    ["math.GT/0309136v1", "math.GT/0309136"],
  ])("parses %s", (input, expected) => {
    expect(parseArxivInput(input)).toBe(expected);
  });

  it.each(["", "transformer", "https://example.com/abs/2201.00978", "12.345"])(
    "returns null for %s",
    (input) => {
      expect(parseArxivInput(input)).toBeNull();
    },
  );
});
