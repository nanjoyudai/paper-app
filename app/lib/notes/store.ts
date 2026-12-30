"use client";

import { useSyncExternalStore } from "react";
import {
  EMPTY_NOTES,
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

export function updateNote(arxivId: string, patch: Partial<PaperNote>): void {
  updateNotesData((data) => {
    const note = data.notes[arxivId];
    if (!note) return data;
    return {
      version: 1,
      notes: { ...data.notes, [arxivId]: { ...note, ...patch, updatedAt: new Date().toISOString() } },
    };
  });
}

// 引用先/引用元のarXiv IDを取得してノートに保存する。429などで失敗した場合は
// nullのまま残し、ノート画面から再取得できるようにする。
export async function fetchNoteLinks(arxivId: string): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetch(`/api/paper-links?arxivId=${encodeURIComponent(arxivId)}`);
    if (!res.ok) return { ok: false, status: res.status };
    const json = (await res.json()) as { referenceArxivIds: string[]; citationArxivIds: string[] };
    // 引用情報の取得は編集ではないので、updatedAtは変えない（インポート時の新旧判定を狂わせないため）。
    updateNotesData((data) => {
      const note = data.notes[arxivId];
      if (!note) return data;
      return {
        version: 1,
        notes: {
          ...data.notes,
          [arxivId]: {
            ...note,
            referenceArxivIds: json.referenceArxivIds,
            citationArxivIds: json.citationArxivIds,
          },
        },
      };
    });
    return { ok: true, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

// ノートを追加し、引用関係はバックグラウンドで取得する。既にあれば何もしない。
export function addNote(input: NewNoteInput): { created: boolean } {
  let created = false;
  updateNotesData((data) => {
    if (data.notes[input.arxivId]) return data;
    created = true;
    return { version: 1, notes: { ...data.notes, [input.arxivId]: createNote(input) } };
  });
  if (created) void fetchNoteLinks(input.arxivId);
  return { created };
}

export function useHasNote(arxivId: string | null): boolean {
  const data = useNotes();
  return Boolean(arxivId && data?.notes[arxivId]);
}
