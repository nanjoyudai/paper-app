"use client";

import { useMemo, useState } from "react";
import { buildNoteEdges, layoutGraph, type NoteEdge } from "../../lib/notes/graph";
import {
  NOTE_STATUS_LABELS,
  NOTE_STATUSES,
  formatPublished,
  shortLabels,
  type NoteStatus,
  type PaperNote,
} from "../../lib/notes/model";

const WIDTH = 640;
const HEIGHT = 460;
const NODE_R = 8;
// これ以下のノート数なら全ノードにラベルを出す。多いと重なるので、選択中・ホバー中だけにする。
const ALWAYS_LABEL_MAX = 20;

export const STATUS_COLORS: Record<NoteStatus, string> = {
  toRead: "var(--notes-status-to-read)",
  reading: "var(--notes-status-reading)",
  done: "var(--notes-status-done)",
};

// 辺の端点をノードの円周で止める（矢印が円に隠れないように）。
function trimmedLine(x1: number, y1: number, x2: number, y2: number, trim: number) {
  const d = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = (x2 - x1) / d;
  const uy = (y2 - y1) / d;
  return { x1: x1 + ux * trim, y1: y1 + uy * trim, x2: x2 - ux * trim, y2: y2 - uy * trim };
}

const EDGE_STYLE: Record<NoteEdge["kind"], { stroke: string; dash?: string; width: number }> = {
  citation: { stroke: "var(--notes-edge-strong)", width: 1.5 },
  manual: { stroke: "var(--notes-edge-strong)", dash: "5 4", width: 1.5 },
  tag: { stroke: "var(--notes-edge-weak)", dash: "2 3", width: 1 },
};

export function NotesGraph({
  notes,
  selectedId,
  onSelect,
}: {
  notes: PaperNote[];
  selectedId: string | null;
  onSelect: (noteId: string) => void;
}) {
  const [includeTags, setIncludeTags] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // 配置はノートの集合と辺だけで決まり、メモ本文の編集では変わらないようにする
  // （入力のたびにノードが動くと落ち着かないため、依存キーを絞っている）。
  const structureKey = notes
    .map((n) => `${n.id}:${n.tags.join(",")}:${n.manualLinks.join(",")}:${n.referenceIds?.length ?? "-"}:${n.citationIds?.length ?? "-"}`)
    .join("|");

  const { edges, positions } = useMemo(() => {
    const edges = buildNoteEdges(notes, { includeTags });
    const positions = new Map(
      layoutGraph(
        notes.map((n) => n.id),
        edges,
        { width: WIDTH, height: HEIGHT },
      ).map((p) => [p.id, p]),
    );
    return { edges, positions };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureKey, includeTags]);

  const notesById = new Map(notes.map((n) => [n.id, n]));
  // ラベルは「Itoh 2017」形式。タイトルは長く、ノードが近いと重なって読めないため。全文はツールチップに出す。
  const labels = useMemo(() => shortLabels(notes), [notes]);
  const focusId = hoveredId ?? selectedId;
  const neighborIds = new Set(
    focusId
      ? edges.flatMap((e) => (e.from === focusId ? [e.to] : e.to === focusId ? [e.from] : []))
      : [],
  );

  const citationCount = edges.filter((e) => e.kind === "citation").length;
  const missingLinks = notes.filter((n) => n.referenceIds === null).length;
  const hovered = hoveredId ? notesById.get(hoveredId) : null;
  const hoveredPos = hoveredId ? positions.get(hoveredId) : null;

  if (notes.length === 0) {
    return <p className="text-sm text-zinc-500 dark:text-zinc-400">条件に合うノートがありません。</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-zinc-600 dark:text-zinc-400">
        {NOTE_STATUSES.map((s) => (
          <span key={s} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: STATUS_COLORS[s] }} />
            {NOTE_STATUS_LABELS[s]}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <svg width="22" height="8" aria-hidden>
            <line x1="0" y1="4" x2="22" y2="4" stroke="var(--notes-edge-strong)" strokeWidth="1.5" />
          </svg>
          引用（矢印の先が引用された論文）
        </span>
        <span className="flex items-center gap-1.5">
          <svg width="22" height="8" aria-hidden>
            <line x1="0" y1="4" x2="22" y2="4" stroke="var(--notes-edge-strong)" strokeWidth="1.5" strokeDasharray="5 4" />
          </svg>
          手動リンク
        </span>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={includeTags} onChange={(e) => setIncludeTags(e.target.checked)} />
          <svg width="22" height="8" aria-hidden>
            <line x1="0" y1="4" x2="22" y2="4" stroke="var(--notes-edge-weak)" strokeWidth="1" strokeDasharray="2 3" />
          </svg>
          共通タグ
        </label>
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="w-full rounded-lg border border-zinc-200 dark:border-zinc-800"
          style={{ backgroundColor: "var(--relation-map-surface)" }}
          role="img"
          aria-label={`ノート${notes.length}件の関係グラフ。引用関係${citationCount}本。`}
          onClick={() => setHoveredId(null)}
        >
          <defs>
            <marker id="notes-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--notes-edge-strong)" />
            </marker>
          </defs>

          {edges.map((e, i) => {
            const a = positions.get(e.from);
            const b = positions.get(e.to);
            if (!a || !b) return null;
            const style = EDGE_STYLE[e.kind];
            const line = trimmedLine(a.x, a.y, b.x, b.y, NODE_R + 2);
            const dimmed = focusId !== null && e.from !== focusId && e.to !== focusId;
            return (
              <line
                key={i}
                {...line}
                stroke={style.stroke}
                strokeWidth={style.width}
                strokeDasharray={style.dash}
                markerEnd={e.kind === "citation" ? "url(#notes-arrow)" : undefined}
                opacity={dimmed ? 0.15 : 0.9}
              />
            );
          })}

          {notes.map((n) => {
            const p = positions.get(n.id);
            if (!p) return null;
            const isSelected = n.id === selectedId;
            const isFocus = n.id === focusId;
            const dimmed = focusId !== null && !isFocus && !neighborIds.has(n.id);
            const showLabel = notes.length <= ALWAYS_LABEL_MAX || isFocus || neighborIds.has(n.id);
            // ラベルが右端からはみ出さないよう、右寄りのノードはラベルを左側に出す。
            const labelOnLeft = p.x > WIDTH * 0.7;
            return (
              <g
                key={n.id}
                className="cursor-pointer"
                opacity={dimmed ? 0.3 : 1}
                onMouseEnter={() => setHoveredId(n.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(n.id);
                }}
              >
                {/* 当たり判定はマークより大きく取る */}
                <circle cx={p.x} cy={p.y} r={NODE_R + 8} fill="transparent" />
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={NODE_R}
                  fill={STATUS_COLORS[n.status]}
                  stroke={isSelected ? "var(--relation-map-center)" : "var(--relation-map-surface)"}
                  strokeWidth={isSelected ? 2.5 : 2}
                />
                {showLabel && (
                  <text
                    x={labelOnLeft ? p.x - NODE_R - 4 : p.x + NODE_R + 4}
                    y={p.y + 4}
                    textAnchor={labelOnLeft ? "end" : "start"}
                    fontSize="11"
                    fontWeight={isSelected ? 600 : 400}
                    // 背景色の縁取りで、ラベルの下を通る辺と文字が重なっても読めるようにする
                    stroke="var(--relation-map-surface)"
                    strokeWidth={3}
                    paintOrder="stroke"
                    className="pointer-events-none fill-zinc-700 dark:fill-zinc-300"
                  >
                    {labels.get(n.id)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {hovered && hoveredPos && (
          <div
            className="pointer-events-none absolute z-10 max-w-xs rounded-md border border-zinc-200 bg-white px-3 py-2 text-xs shadow-md dark:border-zinc-700 dark:bg-zinc-900"
            style={{
              left: `${(hoveredPos.x / WIDTH) * 100}%`,
              top: `${(hoveredPos.y / HEIGHT) * 100}%`,
              transform: `translate(${hoveredPos.x > WIDTH / 2 ? "calc(-100% - 12px)" : "12px"}, 12px)`,
            }}
          >
            <p className="font-medium text-zinc-900 dark:text-zinc-100">{hovered.title}</p>
            <p className="mt-1 text-zinc-500 dark:text-zinc-400">
              {NOTE_STATUS_LABELS[hovered.status]}
              {hovered.published ? ` ・ ${formatPublished(hovered.published)}` : ""}
              {hovered.venue ? ` ・ ${hovered.venue}` : ""}
            </p>
            {hovered.tags.length > 0 && (
              <p className="mt-1 text-zinc-500 dark:text-zinc-400">#{hovered.tags.join(" #")}</p>
            )}
            <p className="mt-1 text-zinc-400 dark:text-zinc-500">クリックでノートを開く</p>
          </div>
        )}
      </div>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        ノート{notes.length}件・引用関係{citationCount}本。
        引用関係はSemantic Scholarのデータのうち、arXiv IDかDOIで照合できた論文同士のものを表示しています（手入力の論文は対象外）。
        {missingLinks > 0 && ` 引用情報を未取得のノートが${missingLinks}件あります（ノート画面から再取得できます）。`}
      </p>
    </div>
  );
}
