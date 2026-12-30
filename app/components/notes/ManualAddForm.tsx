"use client";

import { useState } from "react";
import { addNote } from "../../lib/notes/store";

const inputClass =
  "rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm text-black outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50";

// DOIの無い論文（国内の学会発表・紀要など）を手入力で追加するフォーム。普段は畳んでおく。
export function ManualAddForm({ onAdded }: { onAdded: (id: string, title: string) => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [authors, setAuthors] = useState("");
  const [year, setYear] = useState("");
  const [venue, setVenue] = useState("");
  const [link, setLink] = useState("");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;

    const id = `manual:${crypto.randomUUID()}`;
    addNote({
      id,
      arxivId: null,
      doi: null,
      title: trimmedTitle,
      authors: authors
        .split(/[,、]/)
        .map((a) => a.trim())
        .filter(Boolean),
      published: /^\d{4}$/.test(year.trim()) ? `${year.trim()}-01-01T00:00:00Z` : null,
      venue: venue.trim() || null,
      summary: null,
      link: link.trim(),
    });
    setTitle("");
    setAuthors("");
    setYear("");
    setVenue("");
    setLink("");
    setIsOpen(false);
    onAdded(id, trimmedTitle);
  }

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="self-start text-sm text-zinc-600 hover:underline dark:text-zinc-400"
      >
        DOIが無い論文を手入力で追加 ▼
      </button>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-2 rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">手入力で追加</span>
        <button
          type="button"
          onClick={() => setIsOpen(false)}
          className="text-xs text-zinc-500 hover:underline dark:text-zinc-400"
        >
          閉じる
        </button>
      </div>
      <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="タイトル（必須）" className={inputClass} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[2fr_1fr]">
        <input value={authors} onChange={(e) => setAuthors(e.target.value)} placeholder="著者（カンマ区切り）" className={inputClass} />
        <input value={year} onChange={(e) => setYear(e.target.value)} placeholder="発表年（例: 2019）" inputMode="numeric" className={inputClass} />
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="掲載誌・学会（例: 日本認知科学会大会）" className={inputClass} />
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="URL（任意）" type="url" className={inputClass} />
      </div>
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        手入力の論文は引用関係を自動で取得できません。関連するノートとは「手動リンク」でつないでください。
      </p>
      <button
        type="submit"
        disabled={!title.trim()}
        className="self-end rounded-md bg-black px-4 py-1.5 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
      >
        追加
      </button>
    </form>
  );
}
