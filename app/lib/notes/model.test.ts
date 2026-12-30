import { describe, expect, it } from "vitest";
import {
  createNote,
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

function note(arxivId: string, overrides: Partial<PaperNote> = {}): PaperNote {
  return {
    ...createNote(
      { arxivId, title: `Paper ${arxivId}`, authors: ["A. Author"], published: null, summary: null, link: "" },
      new Date("2026-01-01T00:00:00Z"),
    ),
    ...overrides,
  };
}

function data(...notes: PaperNote[]): NotesData {
  return { version: 1, notes: Object.fromEntries(notes.map((n) => [n.arxivId, n])) };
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
    expect(parseNotesData("{not json")).toEqual({ version: 1, notes: {} });
  });

  it("accepts a bare array and fills defaults for missing fields", () => {
    const result = parseNotesData(JSON.stringify([{ arxivId: "1", title: "T", status: "bogus" }]));
    expect(result.notes["1"].status).toBe("toRead");
    expect(result.notes["1"].fields.method).toBe("");
    expect(result.notes["1"].referenceArxivIds).toBeNull();
  });

  it("drops entries without arxivId or title", () => {
    const result = parseNotesData(JSON.stringify([{ title: "no id" }, { arxivId: "2" }, null]));
    expect(result.notes).toEqual({});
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
