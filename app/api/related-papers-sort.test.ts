import { describe, expect, it } from "vitest";
import { citationsPerYearScore, parseSortBy } from "./related-papers-sort";

describe("parseSortBy", () => {
  it("accepts a known value", () => {
    expect(parseSortBy("newest")).toBe("newest");
  });

  it("falls back to the default for an unknown value", () => {
    expect(parseSortBy("bogus")).toBe("citationCount");
  });

  it("falls back to the default for null", () => {
    expect(parseSortBy(null)).toBe("citationCount");
  });
});

describe("citationsPerYearScore", () => {
  it("returns 0 when citationCount is null", () => {
    expect(citationsPerYearScore(null, "2020-01-01")).toBe(0);
  });

  it("returns 0 when citationCount is 0 or negative", () => {
    expect(citationsPerYearScore(0, "2020-01-01")).toBe(0);
  });

  it("returns 0 when publicationDate is null", () => {
    expect(citationsPerYearScore(100, null)).toBe(0);
  });

  it("returns 0 for an unparseable publicationDate", () => {
    expect(citationsPerYearScore(100, "not-a-date")).toBe(0);
  });

  it("divides citationCount by elapsed years, floored at 1 year", () => {
    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
    // 1年未満の経過でも分母は最低1年として扱われるため、スコアはcitationCount以下になる。
    const score = citationsPerYearScore(100, oneYearAgo.toISOString());
    expect(score).toBeLessThanOrEqual(100);
    expect(score).toBeGreaterThan(0);
  });

  it("scores older highly-cited papers lower per year than recent ones with the same count", () => {
    const now = new Date();
    const recent = new Date(now);
    recent.setMonth(recent.getMonth() - 1);
    const old = new Date(now);
    old.setFullYear(old.getFullYear() - 10);

    const recentScore = citationsPerYearScore(100, recent.toISOString());
    const oldScore = citationsPerYearScore(100, old.toISOString());

    expect(recentScore).toBeGreaterThan(oldScore);
  });
});
