"use client";

import { useSyncExternalStore } from "react";
import {
  EMPTY_NOTES,
  canFetchLinks,
  createNote,
  parseNotesData,
  serializeNotesData,
  type NewNoteInput,
  type NotesData,
  type PaperNote,
} from "./model";

// 読書ノートはブラウザのlocalStorageに保存する。公開デプロイ上にログイン機能がないため、
// サーバー側DBに書き込むと誰のノートでも誰でも書き換えられてしまう。個人のメモという性質上、
// 端末内に閉じた保存＋JSONの書き出し/読み込みで持ち運ぶ方式にした。
const STORAGE_KEY = "paper-app:notes:v1";
const CHANGE_EVENT = "paper-app:notes-changed";

let cachedRaw: string | null | undefined;
let cachedData: NotesData = EMPTY_NOTES;

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

// useSyncExternalStoreは毎回同じ参照を返さないと無限に再レンダリングするため、
// 生の文字列が変わったときだけパースし直す。
function getSnapshot(): NotesData {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedData = raw ? parseNotesData(raw) : EMPTY_NOTES;
  }
  return cachedData;
}

// サーバー描画時はlocalStorageが読めないので、「まだ読み込んでいない」を表すnullを返す
// （ノートが0件なのか未読み込みなのかを画面側で区別するため）。
function getServerSnapshot(): NotesData | null {
  return null;
}

function subscribe(onChange: () => void): () => void {
  // storageイベントは別タブでの変更、CHANGE_EVENTは同じタブ内での変更を拾う。
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function writeNotesData(data: NotesData): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, serializeNotesData(data));
  } catch (err) {
    // 容量超過・プライベートブラウズなど
    console.error("Failed to save notes", err);
    return false;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return true;
}

export function updateNotesData(updater: (data: NotesData) => NotesData): boolean {
  return writeNotesData(updater(getSnapshot()));
}

export function useNotes(): NotesData | null {
  return useSyncExternalStore<NotesData | null>(subscribe, getSnapshot, getServerSnapshot);
}

export function updateNote(noteId: string, patch: Partial<PaperNote>): void {
  updateNotesData((data) => {
    const note = data.notes[noteId];
    if (!note) return data;
    return {
      version: 2,
      notes: { ...data.notes, [noteId]: { ...note, ...patch, updatedAt: new Date().toISOString() } },
    };
  });
}

export type PaperLinks = {
  self: { arxivId: string | null; doi: string | null };
  referenceIds: string[];
  citationIds: string[];
};

// /api/paper-linksを呼ぶ。self にはこの論文自身のarXiv IDとDOI（arXiv版と出版版の対応）が入る。
export async function fetchPaperLinks(ids: {
  arxivId: string | null;
  doi: string | null;
}): Promise<{ ok: true; links: PaperLinks } | { ok: false; status: number }> {
  const query = ids.arxivId
    ? `arxivId=${encodeURIComponent(ids.arxivId)}`
    : ids.doi
      ? `doi=${encodeURIComponent(ids.doi)}`
      : null;
  if (!query) return { ok: false, status: 400 };

  try {
    const res = await fetch(`/api/paper-links?${query}`);
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, links: (await res.json()) as PaperLinks };
  } catch {
    return { ok: false, status: 0 };
  }
}

// 取得した引用関係と、新たに分かった識別子（arXiv版ならDOI、出版版ならarXiv ID）をノートに保存する。
// 引用情報の取得は編集ではないので、updatedAtは変えない（インポート時の新旧判定を狂わせないため）。
function applyLinks(noteId: string, links: PaperLinks) {
  updateNotesData((data) => {
    const current = data.notes[noteId];
    if (!current) return data;
    return {
      version: 2,
      notes: {
        ...data.notes,
        [noteId]: {
          ...current,
          arxivId: current.arxivId ?? links.self.arxivId,
          doi: current.doi ?? links.self.doi,
          referenceIds: links.referenceIds,
          citationIds: links.citationIds,
        },
      },
    };
  });
}

// 引用先/引用元の識別子を取得してノートに保存する。429などで失敗した場合は
// nullのまま残し、ノート画面から再取得できるようにする。
export async function fetchNoteLinks(
  note: Pick<PaperNote, "id" | "arxivId" | "doi">,
): Promise<{ ok: boolean; status: number }> {
  if (!canFetchLinks(note)) return { ok: true, status: 200 };
  const result = await fetchPaperLinks(note);
  if (!result.ok) return { ok: false, status: result.status };
  applyLinks(note.id, result.links);
  return { ok: true, status: 200 };
}

// ノートを追加する。引用関係（links）を既に取得済みならそのまま保存し、無ければバックグラウンドで取得する。
// 同じキーのノートが既にあれば何もしない。
export function addNote(input: NewNoteInput, links?: PaperLinks): { created: boolean } {
  let created = false;
  updateNotesData((data) => {
    if (data.notes[input.id]) return data;
    created = true;
    return { version: 2, notes: { ...data.notes, [input.id]: createNote(input) } };
  });
  if (created && links) applyLinks(input.id, links);
  else if (created && canFetchLinks(input)) void fetchNoteLinks(input);
  return { created };
}

export function useHasNote(noteId: string | null): boolean {
  const data = useNotes();
  return Boolean(noteId && data?.notes[noteId]);
}
