import { describe, expect, it } from "vitest";
import { identifiersOf } from "./s2-identifiers";

describe("identifiersOf", () => {
  it("emits both arXiv and DOI identifiers, normalized and deduped", () => {
    expect(
      identifiersOf([
        { externalIds: { ArXiv: "2308.04381", DOI: "10.48550/arXiv.2308.04381" } },
        { externalIds: { DOI: "10.1016/J.Cortex.2017.02.004" } },
        { externalIds: { DOI: "10.1016/j.cortex.2017.02.004" } },
        { externalIds: null },
        {},
      ]),
    ).toEqual(["2308.04381", "doi:10.48550/arxiv.2308.04381", "doi:10.1016/j.cortex.2017.02.004"]);
  });
});
