"use client";

import { useState } from "react";
import {
  NOTE_FIELD_LABELS,
  NOTE_FIELDS,
  NOTE_STATUS_LABELS,
  NOTE_STATUSES,
  normalizeTags,
  parseTagInput,
  removeNote,
  toggleManualLink,
  canFetchLinks,
  findDuplicateNotes,
  formatPublished,
  mergeDuplicateNotes,
  type NoteStatus,
  type PaperNote,
} from "../../lib/notes/model";
import { buildNoteEdges } from "../../lib/notes/graph";
import { fetchNoteLinks, updateNote, updateNotesData } from "../../lib/notes/store";
import { STATUS_COLORS } from "./NotesGraph";

function NoteLinkList({
  title,
  notes,
  onSelect,
  onRemove,
}: {
  title: string;
  notes: PaperNote[];
  onSelect: (noteId: string) => void;
  onRemove?: (noteId: string) => void;
}) {
  if (notes.length === 0) return null;
  return (
    <div>
      <h4 className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{title}</h4>
      <ul className="mt-1 flex flex-col gap-1">
        {notes.map((n) => (
          <li key={n.id} className="flex items-start gap-2 text-sm">
            <span
              className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: STATUS_COLORS[n.status] }}
            />
            <button
              type="button"
              onClick={() => onSelect(n.id)}
              className="text-left text-zinc-700 hover:underline dark:text-zinc-300"
            >
              {n.title}
            </button>
            {onRemove && (
              <button
                type="button"
                onClick={() => onRemove(n.id)}
                className="ml-auto shrink-0 text-xs text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                aria-label="リンクを外す"
              >
                外す
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const metaInputClass =
  "rounded-md border border-zinc-300 bg-white px-2 py-1 text-sm text-black outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50";

// 書誌情報の手直し（Crossrefの表記ゆれ・手入力の論文の補完用）。キー（id）とarXiv ID/DOIは変えない。
function MetadataForm({ note }: { note: PaperNote }) {
  const year = note.published?.slice(0, 4) ?? "";
  return (
    <div className="mt-1 grid grid-cols-1 gap-2 rounded-md bg-zinc-50 p-3 text-xs text-zinc-600 sm:grid-cols-[6rem_1fr] sm:items-center dark:bg-zinc-950 dark:text-zinc-400">
      <span>タイトル</span>
      <input
        className={metaInputClass}
        value={note.title}
        onChange={(e) => e.target.value.trim() && updateNote(note.id, { title: e.target.value })}
      />
      <span>著者（カンマ区切り）</span>
      <input
        className={metaInputClass}
        defaultValue={note.authors.join(", ")}
        onBlur={(e) =>
          updateNote(note.id, {
            authors: e.target.value
              .split(/[,、]/)
              .map((a) => a.trim())
              .filter(Boolean),
          })
        }
      />
      <span>発表年</span>
      <input
        className={metaInputClass}
        inputMode="numeric"
        defaultValue={year}
        onBlur={(e) => {
          const y = e.target.value.trim();
          if (y === year) return;
          updateNote(note.id, { published: /^\d{4}$/.test(y) ? y : null });
        }}
      />
      <span>掲載誌・学会</span>
      <input
        className={metaInputClass}
        value={note.venue ?? ""}
        onChange={(e) => updateNote(note.id, { venue: e.target.value || null })}
      />
      <span>リンク</span>
      <input
        className={metaInputClass}
        type="url"
        value={note.link}
        onChange={(e) => updateNote(note.id, { link: e.target.value })}
      />
    </div>
  );
}

export function NoteEditor({
  note,
  allNotes,
  allTags,
  onSelect,
  onDeleted,
}: {
  note: PaperNote;
  allNotes: Record<string, PaperNote>;
  allTags: string[];
  onSelect: (noteId: string) => void;
  onDeleted: () => void;
}) {
  const [tagInput, setTagInput] = useState("");
  const [linkTarget, setLinkTarget] = useState("");
  const [isFetchingLinks, setIsFetchingLinks] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [showAbstract, setShowAbstract] = useState(false);
  const [isEditingMeta, setIsEditingMeta] = useState(false);

  const id = note.id;
  const others = Object.values(allNotes).filter((n) => n.id !== id);

  // グラフと同じ辺の計算（arXiv ID・DOIのどちらでも照合）を使い、一覧とグラフの食い違いを防ぐ。
  const citationEdges = buildNoteEdges(Object.values(allNotes), { includeTags: false }).filter(
    (e) => e.kind === "citation",
  );
  const cites = citationEdges.filter((e) => e.from === id).map((e) => allNotes[e.to]);
  const citedBy = citationEdges.filter((e) => e.to === id).map((e) => allNotes[e.from]);
  const manual = note.manualLinks.map((l) => allNotes[l]).filter((n): n is PaperNote => Boolean(n));
  const duplicates = findDuplicateNotes({ version: 2, notes: allNotes }, id);
  const linkCandidates = others
    .filter((o) => !note.manualLinks.includes(o.id))
    .sort((a, b) => a.title.localeCompare(b.title));

  function addTags() {
    const added = parseTagInput(tagInput);
    if (added.length === 0) return;
    updateNote(id, { tags: normalizeTags([...note.tags, ...added]) });
    setTagInput("");
  }

  async function refetchLinks() {
    setIsFetchingLinks(true);
    setLinkError(null);
    const { ok, status } = await fetchNoteLinks(note);
    setIsFetchingLinks(false);
    if (!ok) {
      setLinkError(
        status === 429
          ? "Semantic Scholarが混み合っています。少し待ってから再試行してください。"
          : "引用情報を取得できませんでした。",
      );
    }
  }

  function handleDelete() {
    if (!window.confirm(`「${note.title}」のノートを削除しますか？（元に戻せません）`)) return;
    updateNotesData((data) => removeNote(data, id));
    onDeleted();
  }

  return (
    <article className="flex flex-col gap-5 rounded-lg border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
      {duplicates.map((dup) => (
        <div
          key={dup.id}
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
        >
          <p>
            同じ論文のノートが別にあります（arXiv版と出版版など）:{" "}
            <button type="button" onClick={() => onSelect(dup.id)} className="font-medium underline">
              {dup.title}
            </button>
          </p>
          <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
            統合すると、記入内容はつなげて残し、タグ・リンクはまとめ、読書状況は進んでいる方になります。
          </p>
          <button
            type="button"
            onClick={() => {
              if (!window.confirm(`「${dup.title}」をこのノートに統合しますか？（統合元のノートは削除されます）`)) return;
              updateNotesData((data) => mergeDuplicateNotes(data, id, dup.id));
            }}
            className="mt-2 rounded-md border border-amber-400 px-2 py-0.5 text-xs font-medium hover:bg-amber-100 dark:border-amber-700 dark:hover:bg-amber-900"
          >
            このノートに統合する
          </button>
        </div>
      ))}

      <header className="flex flex-col gap-1">
        {/* リンク先の無い手入力の論文は、クリックしても何も起きないリンクにせず、ただの見出しにする */}
        {note.link ? (
          <a
            href={note.link}
            target="_blank"
            rel="noopener noreferrer"
            className="text-lg font-medium text-black hover:underline dark:text-zinc-50"
          >
            {note.title}
          </a>
        ) : (
          <h2 className="text-lg font-medium text-black dark:text-zinc-50">{note.title}</h2>
        )}
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {[
            note.authors.join(", "),
            formatPublished(note.published),
            note.venue,
            note.arxivId ? `arXiv:${note.arxivId}` : null,
            note.doi ? `DOI:${note.doi}` : null,
            !note.arxivId && !note.doi ? "手入力" : null,
          ]
            .filter(Boolean)
            .join(" ・ ")}
        </p>
        <button
          type="button"
          onClick={() => setIsEditingMeta((v) => !v)}
          className="self-start text-xs text-zinc-500 hover:underline dark:text-zinc-400"
        >
          {isEditingMeta ? "書誌情報の編集を閉じる ▲" : "書誌情報を編集 ▼"}
        </button>
        {isEditingMeta && <MetadataForm note={note} />}
        {note.summary && (
          <div>
            <button
              type="button"
              onClick={() => setShowAbstract((v) => !v)}
              className="text-xs text-zinc-500 hover:underline dark:text-zinc-400"
            >
              {showAbstract ? "abstractを閉じる ▲" : "abstractを見る ▼"}
            </button>
            {showAbstract && (
              <p className="mt-1 text-sm leading-6 text-zinc-600 dark:text-zinc-400">{note.summary}</p>
            )}
          </div>
        )}
      </header>

      <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="読書状況">
        {NOTE_STATUSES.map((s: NoteStatus) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={note.status === s}
            onClick={() => updateNote(id, { status: s })}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${
              note.status === s
                ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-black"
                : "border-zinc-300 text-zinc-600 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            }`}
          >
            <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: STATUS_COLORS[s] }} />
            {NOTE_STATUS_LABELS[s]}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-1.5">
          {note.tags.map((t) => (
            <span
              key={t}
              className="flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
            >
              #{t}
              <button
                type="button"
                onClick={() => updateNote(id, { tags: note.tags.filter((x) => x !== t) })}
                className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-100"
                aria-label={`タグ「${t}」を外す`}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addTags();
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            list="notes-all-tags"
            placeholder="タグを追加（カンマ区切りで複数可）"
            className="flex-1 rounded-md border border-zinc-300 bg-white px-3 py-1.5 text-sm text-black outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50"
          />
          <datalist id="notes-all-tags">
            {allTags
              .filter((t) => !note.tags.includes(t))
              .map((t) => (
                <option key={t} value={t} />
              ))}
          </datalist>
          <button
            type="submit"
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            追加
          </button>
        </form>
      </div>

      <div className="flex flex-col gap-4">
        {NOTE_FIELDS.map((field) => (
          <label key={field} className="flex flex-col gap-1">
            <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
              {NOTE_FIELD_LABELS[field].label}
            </span>
            <textarea
              value={note.fields[field]}
              onChange={(e) => updateNote(id, { fields: { ...note.fields, [field]: e.target.value } })}
              placeholder={NOTE_FIELD_LABELS[field].placeholder}
              rows={field === "memo" ? 4 : 3}
              className="resize-y rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm leading-6 text-black outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50"
            />
          </label>
        ))}
      </div>

      <section className="flex flex-col gap-3 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium text-zinc-700 dark:text-zinc-300">関連するノート</h3>
          {note.referenceIds !== null && canFetchLinks(note) && (
            <button
              type="button"
              onClick={refetchLinks}
              disabled={isFetchingLinks}
              className="text-xs text-zinc-500 hover:underline disabled:opacity-50 dark:text-zinc-400"
            >
              {isFetchingLinks ? "取得中..." : "引用情報を再取得"}
            </button>
          )}
        </div>

        {note.referenceIds === null && canFetchLinks(note) && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span>この論文の引用情報はまだ取得できていません。</span>
            <button
              type="button"
              onClick={refetchLinks}
              disabled={isFetchingLinks}
              className="rounded-md border border-zinc-300 px-2 py-0.5 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              {isFetchingLinks ? "取得中..." : "取得する"}
            </button>
          </div>
        )}
        {linkError && <p className="text-xs text-amber-700 dark:text-amber-400">{linkError}</p>}

        <NoteLinkList title="このノートが引用している" notes={cites} onSelect={onSelect} />
        <NoteLinkList title="このノートを引用している" notes={citedBy} onSelect={onSelect} />
        <NoteLinkList
          title="手動リンク"
          notes={manual}
          onSelect={onSelect}
          onRemove={(other) => updateNotesData((data) => toggleManualLink(data, id, other))}
        />
        {cites.length === 0 && citedBy.length === 0 && manual.length === 0 && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            他のノートとの引用関係・リンクはまだありません。
            {!canFetchLinks(note) && "手入力の論文は引用関係を自動取得できないため、手動リンクを使ってください。"}
          </p>
        )}

        {linkCandidates.length > 0 && (
          <div className="flex gap-2">
            <select
              value={linkTarget}
              onChange={(e) => setLinkTarget(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm text-black dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-50"
            >
              <option value="">手動でリンクするノートを選ぶ…</option>
              {linkCandidates.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!linkTarget}
              onClick={() => {
                updateNotesData((data) => toggleManualLink(data, id, linkTarget));
                setLinkTarget("");
              }}
              className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              リンク
            </button>
          </div>
        )}
      </section>

      <footer className="flex items-center justify-between border-t border-zinc-200 pt-3 text-xs text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
        <span>最終更新: {new Date(note.updatedAt).toLocaleString("ja-JP")}</span>
        <button type="button" onClick={handleDelete} className="text-red-600 hover:underline dark:text-red-400">
          ノートを削除
        </button>
      </footer>
    </article>
  );
}
