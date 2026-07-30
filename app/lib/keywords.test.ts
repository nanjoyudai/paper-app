import { describe, expect, it } from "vitest";
import { extractKeywords } from "./keywords";

describe("extractKeywords", () => {
  it("returns the most frequent non-stopword terms", () => {
    const text =
      "Transformer networks have achieved great progress for computer vision tasks. " +
      "Transformer-in-Transformer architecture utilizes inner transformer and outer transformer.";

    const result = extractKeywords(text, 3);

    expect(result).toContain("transformer");
    expect(result.length).toBeLessThanOrEqual(3);
  });

  it("excludes stopwords and short words", () => {
    const result = extractKeywords("the a an of in on at by with from up down", 5);
    expect(result).toEqual([]);
  });

  it("excludes common abstract boilerplate words", () => {
    const result = extractKeywords("we propose a novel method and present results using this approach", 5);
    expect(result).toEqual([]);
  });

  it("respects the requested count", () => {
    const text = "alpha alpha beta beta gamma gamma delta delta epsilon epsilon";
    const result = extractKeywords(text, 2);
    expect(result).toHaveLength(2);
  });

  it("returns an empty array for empty input", () => {
    expect(extractKeywords("", 5)).toEqual([]);
  });
});
