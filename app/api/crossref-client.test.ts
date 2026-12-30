import { describe, expect, it } from "vitest";
import { crossrefDateToIso, parseCrossrefWork, stripJats } from "./crossref-client";

describe("crossrefDateToIso", () => {
  it("keeps the known precision instead of padding month/day", () => {
    expect(crossrefDateToIso({ "date-parts": [[2017, 12, 19]] })).toBe("2017-12-19T00:00:00Z");
    expect(crossrefDateToIso({ "date-parts": [[2017, 5]] })).toBe("2017-05");
    expect(crossrefDateToIso({ "date-parts": [[2006]] })).toBe("2006");
    expect(crossrefDateToIso({ "date-parts": [[null]] })).toBeNull();
    expect(crossrefDateToIso(undefined)).toBeNull();
  });
});

describe("stripJats", () => {
  it("removes JATS tags and a leading 'Abstract' heading", () => {
    expect(stripJats("<jats:title>Abstract</jats:title><jats:p>Colour &amp; sound\n  are linked.</jats:p>")).toBe(
      "Colour & sound are linked.",
    );
  });
});

describe("parseCrossrefWork", () => {
  it("maps a Crossref work to a paper", () => {
    expect(
      parseCrossrefWork({
        DOI: "10.1016/J.CORTEX.2017.02.004",
        title: ["Online  neural monitoring"],
        author: [{ given: "Laura J.", family: "Batterink" }, { name: "Consortium X" }, {}],
        issued: { "date-parts": [[2017, 5]] },
        "container-title": ["Cortex"],
      }),
    ).toEqual({
      doi: "10.1016/j.cortex.2017.02.004",
      title: "Online neural monitoring",
      authors: ["Laura J. Batterink", "Consortium X"],
      published: "2017-05",
      venue: "Cortex",
      summary: null,
      link: "https://doi.org/10.1016/j.cortex.2017.02.004",
    });
  });

  it("returns null without a title", () => {
    expect(parseCrossrefWork({ DOI: "10.1/x", title: [] })).toBeNull();
  });
});
