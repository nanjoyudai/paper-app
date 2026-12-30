import { parseArxivInput } from "../arxiv-id";
import { normalizeDoi, noteKeyForDoi } from "../paper-id";

// 読書ノートのデータモデルと、保存・読み込み・インポートの純粋関数。
// 永続化（localStorage）やReactからは独立させ、ユニットテストできるようにしている。

export const NOTE_STATUSES = ["toRead", "reading", "done"] as const;
export type NoteStatus = (typeof NOTE_STATUSES)[number];

export const NOTE_STATUS_LABELS: Record<NoteStatus, string> = {
  toRead: "読みたい",
  reading: "読書中",
  done: "読了",
};

// ノートの記入欄。論文を読むときに毎回同じ観点で整理できるよう、自由記述1つではなく定型にした。
export const NOTE_FIELDS = ["problem", "method", "datasets", "results", "questions", "memo"] as const;
export type NoteField = (typeof NOTE_FIELDS)[number];

export const NOTE_FIELD_LABELS: Record<NoteField, { label: string; placeholder: string }> = {
  problem: { label: "解きたい問題", placeholder: "何が課題で、なぜ重要か" },
  method: { label: "手法", placeholder: "提案手法の要点・既存手法との違い" },
  datasets: { label: "データセット・実験設定", placeholder: "使ったデータ・評価指標・比較対象" },
  results: { label: "結果", placeholder: "主な数値・わかったこと" },
  questions: { label: "疑問点・限界", placeholder: "納得できない点・自分の研究で試したいこと" },
  memo: { label: "自由メモ", placeholder: "その他" },
};

export type PaperNote = {
  // ノートのキー。arXiv論文はarXiv IDそのもの、DOIのみの論文は "doi:<doi>"、
  // 手入力の論文は "manual:<ランダム>"（app/lib/paper-id.ts）。
  id: string;
  arxivId: string | null;
  doi: string | null;
  title: string;
  authors: string[];
  published: string | null;
  // 掲載誌・学会名（Crossrefのcontainer-titleなど）。arXiv論文ではnull。
  venue: string | null;
  summary: string | null;
  link: string;
  status: NoteStatus;
  tags: string[];
  fields: Record<NoteField, string>;
  // ノート追加時にSemantic Scholarから取った、この論文の引用先/引用元の識別子
  // （arXiv IDと "doi:<doi>"。paperIdentifiersと同じ形式）。ノート同士の引用関係を、
  // ノートを追加するたびにAPIを叩き直さず手元で計算するために保存する。
  // nullはまだ取得できていない（429などで失敗した）状態。
  referenceIds: string[] | null;
  citationIds: string[] | null;
  // 引用関係はないが自分の中で関連づけたいノートへの手動リンク（無向）。
  manualLinks: string[];
  createdAt: string;
  updatedAt: string;
};

// version 2でDOI・手入力の論文に対応した（v1はarXiv IDのみ）。v1のデータはsanitizeNoteで自動変換する。
export type NotesData = {
  version: 2;
  notes: Record<string, PaperNote>;
};

export const EMPTY_NOTES: NotesData = { version: 2, notes: {} };

export function emptyFields(): Record<NoteField, string> {
  return { problem: "", method: "", datasets: "", results: "", questions: "", memo: "" };
}

export type NewNoteInput = {
  id: string;
  arxivId: string | null;
  doi: string | null;
  title: string;
  authors: string[];
  published: string | null;
  venue: string | null;
  summary: string | null;
  link: string;
};

// arXiv IDもDOIも無い（手入力の）論文は、Semantic Scholarで引用関係を引けない。
export function canFetchLinks(note: { arxivId: string | null; doi: string | null }): boolean {
  return Boolean(note.arxivId || note.doi);
}

export function defaultLink(ids: { arxivId: string | null; doi: string | null }): string {
  if (ids.doi) return `https://doi.org/${ids.doi}`;
  if (ids.arxivId) return `https://arxiv.org/abs/${ids.arxivId}`;
  return "";
}

export function createNote(input: NewNoteInput, now: Date = new Date()): PaperNote {
  const timestamp = now.toISOString();
  // 引用関係を取得できない論文は「未取得」ではなく「関係なし」として始める（再取得ボタンを出さないため）。
  const links = canFetchLinks(input) ? null : [];
  return {
    ...input,
    status: "toRead",
    tags: [],
    fields: emptyFields(),
    referenceIds: links,
    citationIds: links,
    manualLinks: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

// タグは前後の空白を除いて小文字に揃え、重複を除く（"NLP"と"nlp "を別タグにしないため）。
export function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().toLowerCase().replace(/\s+/g, "-");
    if (tag.length === 0 || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
  }
  return result;
}

export function parseTagInput(input: string): string[] {
  return normalizeTags(input.split(/[,、]/));
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function stableHash(text: string): string {
  // 手入力の論文をインポートしたときのキー用。同じタイトルなら同じキーになり、二重に増えない。
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// 外部から来たJSON（localStorageの中身・インポートしたファイル）を検証してPaperNoteに整える。
// 壊れた・古い形式の項目は既定値で埋め、titleが無いものだけ捨てる。
// - v1形式（arxivIdがキー、referenceArxivIds/citationArxivIds）はv2へ変換する
// - 手で作ったJSONを読み込めるよう、idが無くてもarxivId・doi・titleからキーを決める
export function sanitizeNote(raw: unknown): PaperNote | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;

  const title = asString(r.title).trim();
  if (!title) return null;

  const arxivRaw = asNullableString(r.arxivId);
  const arxivId = arxivRaw ? (parseArxivInput(arxivRaw) ?? arxivRaw) : null;
  const doiRaw = asNullableString(r.doi);
  const doi = doiRaw ? normalizeDoi(doiRaw) : null;

  const id =
    asNullableString(r.id) ??
    arxivId ??
    (doi ? noteKeyForDoi(doi) : `manual:${stableHash(title.toLowerCase())}`);

  const rawFields = (typeof r.fields === "object" && r.fields !== null ? r.fields : {}) as Record<
    string,
    unknown
  >;
  const fields = emptyFields();
  for (const key of NOTE_FIELDS) {
    fields[key] = asString(rawFields[key]);
  }

  const status = NOTE_STATUSES.includes(r.status as NoteStatus) ? (r.status as NoteStatus) : "toRead";
  const createdAt = asString(r.createdAt, new Date(0).toISOString());

  const referenceIds = r.referenceIds ?? r.referenceArxivIds;
  const citationIds = r.citationIds ?? r.citationArxivIds;
  const linksDefault = canFetchLinks({ arxivId, doi }) ? null : [];

  return {
    id,
    arxivId,
    doi,
    title,
    authors: isStringArray(r.authors) ? r.authors : [],
    published: asNullableString(r.published),
    venue: asNullableString(r.venue),
    summary: asNullableString(r.summary),
    link: asNullableString(r.link) ?? defaultLink({ arxivId, doi }),
    status,
    tags: isStringArray(r.tags) ? normalizeTags(r.tags) : [],
    fields,
    referenceIds: isStringArray(referenceIds) ? referenceIds : linksDefault,
    citationIds: isStringArray(citationIds) ? citationIds : linksDefault,
    manualLinks: isStringArray(r.manualLinks) ? r.manualLinks.filter((l) => l !== id) : [],
    createdAt,
    updatedAt: asString(r.updatedAt, createdAt),
  };
}

// エクスポートしたJSON（{version, notes}）と、ノートの配列のどちらも受け付ける。
export function parseNotesData(json: string): NotesData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return EMPTY_NOTES;
  }

  const rawNotes: unknown[] = Array.isArray(parsed)
    ? parsed
    : typeof parsed === "object" && parsed !== null && "notes" in parsed
      ? Object.values((parsed as { notes: Record<string, unknown> }).notes ?? {})
      : [];

  const notes: Record<string, PaperNote> = {};
  for (const raw of rawNotes) {
    const note = sanitizeNote(raw);
    if (note) notes[note.id] = note;
  }
  return { version: 2, notes };
}

export function serializeNotesData(data: NotesData): string {
  return JSON.stringify(data, null, 2);
}

// インポート時の統合。同じ論文のノートが両方にある場合は、updatedAtが新しい方を採用する
// （別の端末で編集したファイルを取り込んでも、手元の新しい編集を古い内容で上書きしないため）。
export function mergeNotesData(
  current: NotesData,
  incoming: NotesData,
): { data: NotesData; added: number; updated: number; skipped: number } {
  const notes = { ...current.notes };
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const note of Object.values(incoming.notes)) {
    const existing = notes[note.id];
    if (!existing) {
      notes[note.id] = note;
      added++;
    } else if (note.updatedAt > existing.updatedAt) {
      notes[note.id] = note;
      updated++;
    } else {
      skipped++;
    }
  }

  return { data: { version: 2, notes }, added, updated, skipped };
}

// 手動リンクは無向なので、両方のノートに相手のIDを入れる/外す。
export function toggleManualLink(data: NotesData, a: string, b: string, now: Date = new Date()): NotesData {
  const noteA = data.notes[a];
  const noteB = data.notes[b];
  if (!noteA || !noteB || a === b) return data;

  const linked = noteA.manualLinks.includes(b);
  const timestamp = now.toISOString();
  const update = (note: PaperNote, other: string): PaperNote => ({
    ...note,
    manualLinks: linked
      ? note.manualLinks.filter((id) => id !== other)
      : Array.from(new Set([...note.manualLinks, other])),
    updatedAt: timestamp,
  });

  return {
    version: 2,
    notes: { ...data.notes, [a]: update(noteA, b), [b]: update(noteB, a) },
  };
}

// ノートを削除するとき、他のノートに残った手動リンクも掃除する。
export function removeNote(data: NotesData, noteId: string): NotesData {
  const notes: Record<string, PaperNote> = {};
  for (const [id, note] of Object.entries(data.notes)) {
    if (id === noteId) continue;
    notes[id] = note.manualLinks.includes(noteId)
      ? { ...note, manualLinks: note.manualLinks.filter((l) => l !== noteId) }
      : note;
  }
  return { version: 2, notes };
}

export function noteMatchesQuery(note: PaperNote, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return true;
  const haystack = [
    note.title,
    note.authors.join(" "),
    note.venue ?? "",
    note.tags.join(" "),
    ...Object.values(note.fields),
  ]
    .join("\n")
    .toLowerCase();
  return q.split(/\s+/).every((word) => haystack.includes(word));
}
