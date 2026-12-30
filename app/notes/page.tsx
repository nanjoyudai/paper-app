"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PaperMetadata } from "../api/paper/route";
import { ManualAddForm } from "../components/notes/ManualAddForm";
import { NoteEditor } from "../components/notes/NoteEditor";
import { NotesGraph, STATUS_COLORS } from "../components/notes/NotesGraph";
import {
  NOTE_STATUS_LABELS,
  NOTE_STATUSES,
  mergeNotesData,
  noteMatchesQuery,
  parseNotesData,
  serializeNotesData,
  type NoteStatus,
} from "../lib/notes/model";
import { buildIdentifierIndex } from "../lib/notes/graph";
import { addNote, fetchPaperLinks, updateNotesData, useNotes } from "../lib/notes/store";
import { noteKeyForDoi, paperIdentifiers, parsePaperInput } from "../lib/paper-id";

type View = "list" | "graph";

const inputClass =
  "rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-black outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50";
const subtleButtonClass =
  "rounded-md border border-zinc-300 px-3 py-1.5 text-sm text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800";

// 選択中のノートをURLの?id=に反映し、リロードや検索画面からのリンクで同じノートを開けるようにする。
// useSearchParamsを使うとページ全体をSuspenseで包む必要があるため、ここではwindow.locationを直接扱う。
function readSelectedIdFromUrl(): string | null {
  return new URLSearchParams(window.location.search).get("id");
}

function writeSelectedIdToUrl(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("id", id);
  else url.searchParams.delete("id");
  window.history.replaceState(null, "", url);
}

export default function NotesPage() {
  const data = useNotes();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<View>("list");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<NoteStatus | "all">("all");
  const [tagFilter, setTagFilter] = useState<string>("");

  const [addInput, setAddInput] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [message, setMessage] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // URLはクライアントでしか読めないため、マウント後に一度だけ同期する。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedId(readSelectedIdFromUrl());
  }, []);

  function select(id: string | null) {
    setSelectedId(id);
    writeSelectedIdToUrl(id);
  }

  const allNotes = useMemo(() => data?.notes ?? {}, [data]);
  const allTags = useMemo(
    () => Array.from(new Set(Object.values(allNotes).flatMap((n) => n.tags))).sort(),
    [allNotes],
  );

  const filtered = useMemo(
    () =>
      Object.values(allNotes)
        .filter((n) => statusFilter === "all" || n.status === statusFilter)
        .filter((n) => !tagFilter || n.tags.includes(tagFilter))
        .filter((n) => noteMatchesQuery(n, query))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [allNotes, statusFilter, tagFilter, query],
  );

  const statusCounts = useMemo(() => {
    const counts: Record<NoteStatus, number> = { toRead: 0, reading: 0, done: 0 };
    for (const n of Object.values(allNotes)) counts[n.status]++;
    return counts;
  }, [allNotes]);

  const selected = selectedId ? allNotes[selectedId] : undefined;

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const input = addInput.trim();
    if (!input) return;

    setIsAdding(true);
    setMessage(null);
    try {
      // 書誌（arXiv/Crossref）と引用関係（Semantic Scholar）を並行して取る。後者からは
      // この論文のもう一方の識別子（arXiv版ならDOI、出版版ならarXiv ID）が分かるため、
      // 「arXiv版のノートがあるのに出版版のDOIで追加して二重になる」のを追加前に防げる。
      const ref = parsePaperInput(input);
      const [res, linksResult] = await Promise.all([
        fetch(`/api/paper?q=${encodeURIComponent(input)}`),
        ref
          ? fetchPaperLinks(ref.kind === "arxiv" ? { arxivId: ref.arxivId, doi: null } : { arxivId: null, doi: ref.doi })
          : Promise.resolve(null),
      ]);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "論文の取得に失敗しました");

      const { paper } = json as { paper: PaperMetadata };
      const links = linksResult?.ok ? linksResult.links : undefined;
      const ids = {
        arxivId: paper.arxivId ?? links?.self.arxivId ?? null,
        doi: paper.doi ?? links?.self.doi ?? null,
      };

      const index = buildIdentifierIndex(Object.values(allNotes));
      const existingId = paperIdentifiers(ids)
        .map((identifier) => index.get(identifier))
        .find(Boolean);
      if (existingId) {
        setAddInput("");
        setMessage({
          kind: "info",
          text: `この論文のノートは既にあります（arXiv版と出版版は同じノートとして扱います）: 「${allNotes[existingId].title}」`,
        });
        select(existingId);
        return;
      }

      const id = paper.arxivId ?? noteKeyForDoi(paper.doi!);
      addNote({ id, ...paper, ...ids }, links);
      setAddInput("");
      setMessage({ kind: "info", text: `「${paper.title}」を追加しました。` });
      select(id);
    } catch (err) {
      setMessage({ kind: "error", text: err instanceof Error ? err.message : "論文の取得に失敗しました" });
    } finally {
      setIsAdding(false);
    }
  }

  function handleExport() {
    if (!data) return;
    const blob = new Blob([serializeNotesData(data)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `paper-notes-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const incoming = parseNotesData(await file.text());
    const count = Object.keys(incoming.notes).length;
    if (count === 0) {
      setMessage({ kind: "error", text: "読み込めるノートがありませんでした（paper-appで書き出したJSONを選んでください）。" });
      return;
    }

    let summary = { added: 0, updated: 0, skipped: 0 };
    const saved = updateNotesData((current) => {
      const result = mergeNotesData(current, incoming);
      summary = result;
      return result.data;
    });
    setMessage(
      saved
        ? { kind: "info", text: `読み込み完了: 追加${summary.added}件・更新${summary.updated}件・手元の方が新しいため維持${summary.skipped}件` }
        : { kind: "error", text: "保存に失敗しました（ブラウザの保存容量を確認してください）。" },
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center bg-zinc-50 px-4 py-12 font-sans dark:bg-black">
      <main className="flex w-full max-w-6xl flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <Link href="/" className="text-sm text-zinc-500 hover:underline dark:text-zinc-400">
              ← 論文検索に戻る
            </Link>
            <h1 className="text-3xl font-semibold tracking-tight text-black dark:text-zinc-50">読書ノート</h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              論文ごとに「問題・手法・データ・結果・疑問点」を記録し、ノート同士の引用関係をグラフで確認できます。
              arXivの論文だけでなく、DOIのある学術誌・学会論文や、手入力の論文も追加できます。
              ノートはこのブラウザ内にだけ保存されます。
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={handleExport} disabled={!data || Object.keys(allNotes).length === 0} className={subtleButtonClass}>
              書き出し（JSON）
            </button>
            <button type="button" onClick={() => fileInputRef.current?.click()} className={subtleButtonClass}>
              読み込み
            </button>
            <input ref={fileInputRef} type="file" accept="application/json,.json" onChange={handleImport} className="hidden" />
          </div>
        </div>

        <form onSubmit={handleAdd} className="flex gap-2">
          <input
            type="text"
            value={addInput}
            onChange={(e) => setAddInput(e.target.value)}
            placeholder="arXivのURL・ID、またはDOIを貼り付けて追加（例: 1706.03762 / 10.1016/j.cortex.2017.02.004）"
            className={`flex-1 ${inputClass}`}
          />
          <button
            type="submit"
            disabled={isAdding || !addInput.trim()}
            className="rounded-md bg-black px-5 py-2 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-zinc-200"
          >
            {isAdding ? "取得中..." : "追加"}
          </button>
        </form>

        <ManualAddForm
          onAdded={(id, title) => {
            setMessage({ kind: "info", text: `「${title}」を手入力で追加しました。` });
            select(id);
          }}
        />

        {message && (
          <p className={`text-sm ${message.kind === "error" ? "text-red-600 dark:text-red-400" : "text-zinc-600 dark:text-zinc-400"}`}>
            {message.text}
          </p>
        )}

        {data === null ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">読み込み中...</p>
        ) : Object.keys(allNotes).length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
            <p>まだノートがありません。</p>
            <p className="mt-1">
              上の欄にarXivのURLやDOIを貼り付けるか、<Link href="/" className="underline">論文検索</Link>の結果から「ノートに追加」してください。
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <section className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-md border border-zinc-300 p-0.5 dark:border-zinc-700" role="tablist">
                  {(["list", "graph"] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      role="tab"
                      aria-selected={view === v}
                      onClick={() => setView(v)}
                      className={`rounded px-3 py-1 text-sm ${
                        view === v
                          ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-black"
                          : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                      }`}
                    >
                      {v === "list" ? "一覧" : "関係グラフ"}
                    </button>
                  ))}
                </div>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="タイトル・著者・メモを検索"
                  className={`min-w-0 flex-1 ${inputClass} py-1.5`}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 text-sm">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as NoteStatus | "all")}
                  className={`${inputClass} py-1`}
                >
                  <option value="all">すべての状況（{Object.keys(allNotes).length}）</option>
                  {NOTE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {NOTE_STATUS_LABELS[s]}（{statusCounts[s]}）
                    </option>
                  ))}
                </select>
                {allTags.length > 0 && (
                  <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} className={`${inputClass} py-1`}>
                    <option value="">すべてのタグ</option>
                    {allTags.map((t) => (
                      <option key={t} value={t}>
                        #{t}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {view === "graph" ? (
                <NotesGraph notes={filtered} selectedId={selectedId} onSelect={select} />
              ) : filtered.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">条件に合うノートがありません。</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {filtered.map((n) => {
                    const filledCount = Object.values(n.fields).filter((v) => v.trim().length > 0).length;
                    return (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => select(n.id)}
                          className={`flex w-full flex-col gap-1 rounded-lg border p-3 text-left ${
                            n.id === selectedId
                              ? "border-zinc-900 bg-white dark:border-zinc-100 dark:bg-zinc-900"
                              : "border-zinc-200 bg-white hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-600"
                          }`}
                        >
                          <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100">{n.title}</span>
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                            <span className="flex items-center gap-1">
                              <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: STATUS_COLORS[n.status] }} />
                              {NOTE_STATUS_LABELS[n.status]}
                            </span>
                            <span>記入 {filledCount}/6</span>
                            {n.tags.map((t) => (
                              <span key={t}>#{t}</span>
                            ))}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="lg:sticky lg:top-6 lg:self-start">
              {selected ? (
                <NoteEditor
                  key={selected.id}
                  note={selected}
                  allNotes={allNotes}
                  allTags={allTags}
                  onSelect={select}
                  onDeleted={() => select(null)}
                />
              ) : (
                <p className="rounded-lg border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
                  左の一覧かグラフからノートを選んでください。
                </p>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
