import { describe, expect, it } from "vitest";
import { buildNoteEdges, layoutGraph } from "./graph";
import { createNote, type PaperNote } from "./model";

function note(id: string, overrides: Partial<PaperNote> = {}): PaperNote {
  return {
    ...createNote({
      id,
      arxivId: id,
      doi: null,
      title: id,
      authors: [],
      published: null,
      venue: null,
      summary: null,
      link: "",
    }),
    ...overrides,
  };
}

describe("buildNoteEdges", () => {
  it("derives a citation edge from either side and dedupes it", () => {
    const notes = [
      note("a", { referenceIds: ["b", "not-in-notes"] }),
      note("b", { citationIds: ["a"] }),
    ];
    expect(buildNoteEdges(notes, { includeTags: false })).toEqual([
      { from: "a", to: "b", kind: "citation", weight: 1 },
    ]);
  });

  it("finds a citation edge even if only the cited paper's data was fetched", () => {
    const notes = [note("a"), note("b", { citationIds: ["a"] })];
    expect(buildNoteEdges(notes, { includeTags: false })).toEqual([
      { from: "a", to: "b", kind: "citation", weight: 1 },
    ]);
  });

  it("matches references by DOI, and by either identifier for papers that have both", () => {
    const notes = [
      // 学術誌の論文（DOIのみ）が、arXiv版とDOIの両方を持つ論文をDOIで引用している
      note("doi:10.1/journal", { arxivId: null, doi: "10.1/journal", referenceIds: ["doi:10.2/both"] }),
      note("2308.04381", { doi: "10.2/both", citationIds: [] }),
      // 手入力の論文は識別子を持たないので引用関係では結ばれない
      note("manual:abc", { arxivId: null, doi: null, referenceIds: [] }),
    ];
    expect(buildNoteEdges(notes, { includeTags: false })).toEqual([
      { from: "doi:10.1/journal", to: "2308.04381", kind: "citation", weight: 1 },
    ]);
  });

  it("dedupes undirected manual links and only adds tag edges when asked", () => {
    const notes = [
      note("a", { manualLinks: ["b"], tags: ["x", "y"] }),
      note("b", { manualLinks: ["a"], tags: ["x", "y"] }),
      note("c", { tags: ["z"] }),
    ];
    expect(buildNoteEdges(notes, { includeTags: false })).toEqual([
      { from: "a", to: "b", kind: "manual", weight: 1 },
    ]);
    expect(buildNoteEdges(notes, { includeTags: true })).toContainEqual({
      from: "a",
      to: "b",
      kind: "tag",
      weight: 2,
    });
  });
});

describe("layoutGraph", () => {
  const ids = ["a", "b", "c", "d", "e"];
  const edges = buildNoteEdges(
    [note("a", { referenceIds: ["b", "c"] }), note("b"), note("c"), note("d"), note("e")],
    { includeTags: false },
  );

  it("keeps every node within the padded bounds", () => {
    const nodes = layoutGraph(ids, edges, { width: 600, height: 400, padding: 30 });
    for (const n of nodes) {
      expect(n.x).toBeGreaterThanOrEqual(30);
      expect(n.x).toBeLessThanOrEqual(570);
      expect(n.y).toBeGreaterThanOrEqual(30);
      expect(n.y).toBeLessThanOrEqual(370);
    }
  });

  it("is deterministic", () => {
    const opts = { width: 600, height: 400 };
    expect(layoutGraph(ids, edges, opts)).toEqual(layoutGraph(ids, edges, opts));
  });

  it("places connected nodes closer than unconnected ones on average", () => {
    const nodes = Object.fromEntries(
      layoutGraph(ids, edges, { width: 600, height: 400 }).map((n) => [n.id, n]),
    );
    const dist = (p: string, q: string) => Math.hypot(nodes[p].x - nodes[q].x, nodes[p].y - nodes[q].y);
    const connected = (dist("a", "b") + dist("a", "c")) / 2;
    const unconnected = (dist("d", "e") + dist("b", "d")) / 2;
    expect(connected).toBeLessThan(unconnected);
  });

  it("centers a single node", () => {
    expect(layoutGraph(["a"], [], { width: 100, height: 80 })).toEqual([{ id: "a", x: 50, y: 40 }]);
  });
});
