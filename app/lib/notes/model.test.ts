import { describe, expect, it } from "vitest";
import {
  createNote,
  findDuplicateNotes,
  formatPublished,
  mergeDuplicateNotes,
  shortLabels,
  mergeNotesData,
  noteMatchesQuery,
  parseNotesData,
  parseTagInput,
  removeNote,
  serializeNotesData,
  toggleManualLink,
  type NotesData,
  type PaperNote,
} from "./model";

function note(id: string, overrides: Partial<PaperNote> = {}): PaperNote {
  return {
    ...createNote(
      {
        id,
        arxivId: id,
        doi: null,
        title: `Paper ${id}`,
        authors: ["A. Author"],
        published: null,
        venue: null,
        summary: null,
        link: `https://arxiv.org/abs/${id}`,
      },
      new Date("2026-01-01T00:00:00Z"),
    ),
    ...overrides,
  };
}

function data(...notes: PaperNote[]): NotesData {
  return { version: 2, notes: Object.fromEntries(notes.map((n) => [n.id, n])) };
}

describe("parseTagInput", () => {
  it("splits on commas (ASCII and Japanese), lowercases, and dedupes", () => {
    expect(parseTagInput("NLP, nlp ,Graph Neural Net、 ")).toEqual(["nlp", "graph-neural-net"]);
  });
});

describe("parseNotesData / serializeNotesData", () => {
  it("round-trips", () => {
    const original = data(note("1706.03762", { tags: ["nlp"] }));
    expect(parseNotesData(serializeNotesData(original))).toEqual(original);
  });

  it("returns empty data for invalid JSON", () => {
    expect(parseNotesData("{not json")).toEqual({ version: 2, notes: {} });
  });

  it("accepts a bare array and fills defaults for missing fields", () => {
    const result = parseNotesData(JSON.stringify([{ arxivId: "1706.03762", title: "T", status: "bogus" }]));
    const n = result.notes["1706.03762"];
    expect(n.status).toBe("toRead");
    expect(n.fields.method).toBe("");
    expect(n.referenceIds).toBeNull();
    expect(n.link).toBe("https://arxiv.org/abs/1706.03762");
  });

  it("drops entries without a title", () => {
    const result = parseNotesData(JSON.stringify([{ arxivId: "2" }, null, "x"]));
    expect(result.notes).toEqual({});
  });

  it("migrates v1 notes (arxivId key, referenceArxivIds)", () => {
    const v1 = {
      version: 1,
      notes: {
        "1810.04805": {
          arxivId: "1810.04805",
          title: "BERT",
          status: "done",
          referenceArxivIds: ["1706.03762"],
          citationArxivIds: [],
          manualLinks: [],
          updatedAt: "2026-12-30T00:00:00Z",
        },
      },
    };
    const n = parseNotesData(JSON.stringify(v1)).notes["1810.04805"];
    expect(n.id).toBe("1810.04805");
    expect(n.doi).toBeNull();
    expect(n.referenceIds).toEqual(["1706.03762"]);
    expect(n.status).toBe("done");
  });

  it("builds keys for hand-written imports with only a DOI or only a title", () => {
    const result = parseNotesData(
      JSON.stringify([
        { title: "Synesthesia study", doi: "https://doi.org/10.1016/J.X.2017.1" },
        { title: "国内学会の論文", venue: "日本心理学会大会" },
      ]),
    );
    const doiNote = result.notes["doi:10.1016/j.x.2017.1"];
    expect(doiNote.link).toBe("https://doi.org/10.1016/j.x.2017.1");
    expect(doiNote.referenceIds).toBeNull();

    const manual = Object.values(result.notes).find((n) => n.title === "国内学会の論文")!;
    expect(manual.id).toMatch(/^manual:/);
    expect(manual.venue).toBe("日本心理学会大会");
    // 引用関係を引けないので「未取得」ではなく「関係なし」
    expect(manual.referenceIds).toEqual([]);
    // 同じタイトルを再度読み込んでも同じキーになる
    expect(parseNotesData(JSON.stringify([{ title: "国内学会の論文" }])).notes[manual.id]).toBeDefined();
  });
});

describe("mergeNotesData", () => {
  it("adds new notes and keeps the more recently updated copy", () => {
    const current = data(
      note("a", { updatedAt: "2026-02-01T00:00:00Z", fields: { ...note("a").fields, memo: "local" } }),
      note("b", { updatedAt: "2026-01-01T00:00:00Z" }),
    );
    const incoming = data(
      note("a", { updatedAt: "2026-01-15T00:00:00Z", fields: { ...note("a").fields, memo: "old" } }),
      note("b", { updatedAt: "2026-03-01T00:00:00Z", status: "done" }),
      note("c"),
    );

    const { data: merged, added, updated, skipped } = mergeNotesData(current, incoming);
    expect(merged.notes.a.fields.memo).toBe("local");
    expect(merged.notes.b.status).toBe("done");
    expect(merged.notes.c).toBeDefined();
    expect({ added, updated, skipped }).toEqual({ added: 1, updated: 1, skipped: 1 });
  });
});

describe("toggleManualLink / removeNote", () => {
  it("links both directions and unlinks on second toggle", () => {
    const linked = toggleManualLink(data(note("a"), note("b")), "a", "b");
    expect(linked.notes.a.manualLinks).toEqual(["b"]);
    expect(linked.notes.b.manualLinks).toEqual(["a"]);

    const unlinked = toggleManualLink(linked, "b", "a");
    expect(unlinked.notes.a.manualLinks).toEqual([]);
    expect(unlinked.notes.b.manualLinks).toEqual([]);
  });

  it("removes dangling manual links when a note is deleted", () => {
    const linked = toggleManualLink(data(note("a"), note("b")), "a", "b");
    const result = removeNote(linked, "b");
    expect(result.notes.b).toBeUndefined();
    expect(result.notes.a.manualLinks).toEqual([]);
  });
});

describe("noteMatchesQuery", () => {
  it("matches every word across title, tags and note fields", () => {
    const n = note("a", { tags: ["vision"], fields: { ...note("a").fields, method: "uses contrastive loss" } });
    expect(noteMatchesQuery(n, "vision contrastive")).toBe(true);
    expect(noteMatchesQuery(n, "vision diffusion")).toBe(false);
    expect(noteMatchesQuery(n, "  ")).toBe(true);
  });
});

describe("formatPublished", () => {
  it.each([
    ["2023", "2023"],
    ["2017-05", "2017/5"],
    ["2018-01-01T00:00:00Z", "2018"],
    ["2017-05-01T00:00:00Z", "2017/5"],
    ["2017-12-19T00:00:00Z", "2017/12/19"],
    ["2017-06-12T17:57:34Z", "2017/6/12"],
  ])("formats %s as %s", (input, expected) => {
    expect(formatPublished(input)).toBe(expected);
  });

  it("returns null for null", () => {
    expect(formatPublished(null)).toBeNull();
  });
});

describe("shortLabels", () => {
  it("uses family name and year, with et al. for 3+ authors and a/b for collisions", () => {
    const labels = shortLabels([
      note("a", { authors: ["Kosuke Itoh", "T. Nakada"], published: "2017-12-19T00:00:00Z", title: "B title" }),
      note("b", { authors: ["Itoh, K."], published: "2017", title: "A title" }),
      note("c", { authors: ["Genji Kawakita", "A", "B"], published: "2024-07-10T00:00:00Z" }),
      note("d", { authors: ["伊藤 公介"], published: "2019" }),
      note("e", { authors: [], title: "A very long title without authors" }),
    ]);
    expect(labels.get("a")).toBe("Itoh 2017b");
    expect(labels.get("b")).toBe("Itoh 2017a");
    expect(labels.get("c")).toBe("Kawakita et al. 2024");
    expect(labels.get("d")).toBe("伊藤 2019");
    expect(labels.get("e")).toBe("A very long titl…");
  });
});

describe("findDuplicateNotes / mergeDuplicateNotes", () => {
  const arxiv = note("2308.04381", {
    doi: "10.1038/s41598-024-65604-1",
    status: "done",
    tags: ["gw"],
    fields: { ...note("x").fields, method: "GW alignment" },
    referenceIds: ["1"],
    manualLinks: ["other"],
  });
  const journal = note("doi:10.1038/s41598-024-65604-1", {
    arxivId: null,
    doi: "10.1038/s41598-024-65604-1",
    venue: "Scientific Reports",
    status: "reading",
    tags: ["クオリア構造"],
    fields: { ...note("x").fields, method: "Gromov-Wasserstein", memo: "出版版" },
    referenceIds: ["2"],
  });
  const other = note("other", { manualLinks: ["2308.04381"] });
  const all = data(arxiv, journal, other);

  it("finds a note that shares the DOI", () => {
    expect(findDuplicateNotes(all, journal.id).map((n) => n.id)).toEqual(["2308.04381"]);
    expect(findDuplicateNotes(all, "other")).toEqual([]);
  });

  it("merges into the kept note without losing content, and re-points manual links", () => {
    const merged = mergeDuplicateNotes(all, journal.id, arxiv.id, new Date("2026-12-31T00:00:00Z"));
    const n = merged.notes[journal.id];
    expect(merged.notes[arxiv.id]).toBeUndefined();
    expect(n.arxivId).toBe("2308.04381");
    expect(n.venue).toBe("Scientific Reports");
    expect(n.status).toBe("done");
    expect(n.tags).toEqual(["クオリア構造", "gw"]);
    expect(n.fields.method).toBe("Gromov-Wasserstein\n\nGW alignment");
    expect(n.fields.memo).toBe("出版版");
    expect(n.referenceIds).toEqual(["2", "1"]);
    expect(n.manualLinks).toEqual(["other"]);
    expect(merged.notes.other.manualLinks).toEqual([journal.id]);
  });

  it("prefers the published version's bibliography even when merging into the arXiv note", () => {
    const merged = mergeDuplicateNotes(all, arxiv.id, journal.id);
    const n = merged.notes[arxiv.id];
    expect(n.venue).toBe("Scientific Reports");
    expect(n.title).toBe(journal.title);
    expect(n.link).toBe(journal.link);
    expect(n.arxivId).toBe("2308.04381");
    expect(n.fields.method).toBe("GW alignment\n\nGromov-Wasserstein");
  });
});
