import { describe, expect, it } from "vitest";
import { normalizeDoi, paperIdentifiers, parsePaperInput } from "./paper-id";

describe("normalizeDoi", () => {
  it.each([
    ["10.1016/j.cortex.2017.02.004", "10.1016/j.cortex.2017.02.004"],
    ["https://doi.org/10.1016/J.CORTEX.2017.02.004", "10.1016/j.cortex.2017.02.004"],
    ["http://dx.doi.org/10.3389/fpsyg.2013.00001", "10.3389/fpsyg.2013.00001"],
    ["doi: 10.1371/journal.pone.0123456.", "10.1371/journal.pone.0123456"],
    ["https://doi.org/10.1002%2Fajmg.b.32037", "10.1002/ajmg.b.32037"],
  ])("normalizes %s", (input, expected) => {
    expect(normalizeDoi(input)).toBe(expected);
  });

  it.each(["", "1706.03762", "10.12/short-registrant", "https://example.com/10.1016/x"])(
    "rejects %s",
    (input) => {
      expect(normalizeDoi(input)).toBeNull();
    },
  );
});

describe("parsePaperInput", () => {
  it("detects DOIs and arXiv IDs", () => {
    expect(parsePaperInput("https://doi.org/10.1016/j.cortex.2017.02.004")).toEqual({
      kind: "doi",
      doi: "10.1016/j.cortex.2017.02.004",
    });
    expect(parsePaperInput("https://arxiv.org/abs/2308.04381v2")).toEqual({ kind: "arxiv", arxivId: "2308.04381" });
    expect(parsePaperInput("共感覚")).toBeNull();
  });
});

describe("paperIdentifiers", () => {
  it("lists the arXiv ID and the prefixed DOI", () => {
    expect(paperIdentifiers({ arxivId: "2308.04381", doi: "10.1/x" })).toEqual(["2308.04381", "doi:10.1/x"]);
    expect(paperIdentifiers({ arxivId: null, doi: null })).toEqual([]);
  });
});
