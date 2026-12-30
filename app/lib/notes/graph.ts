import { paperIdentifiers } from "../paper-id";
import type { PaperNote } from "./model";

// ノート同士の関係グラフ。辺は3種類:
// - citation: 引用関係（有向。from が to を引用している）
// - manual: 自分で張った手動リンク（無向）
// - tag: 共通のタグを持つ（無向、weight=共通タグ数）
export type EdgeKind = "citation" | "manual" | "tag";

export type NoteEdge = {
  from: string;
  to: string;
  kind: EdgeKind;
  weight: number;
};

function undirectedKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// 識別子（arXiv ID / "doi:<doi>"）から、その論文のノートのキーを引く表。
// arXiv版とDOIの両方を持つ論文も、どちらの識別子で参照されても同じノートに解決できる。
export function buildIdentifierIndex(notes: PaperNote[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const note of notes) {
    index.set(note.id, note.id);
    for (const identifier of paperIdentifiers(note)) index.set(identifier, note.id);
  }
  return index;
}

export function buildNoteEdges(notes: PaperNote[], options: { includeTags: boolean }): NoteEdge[] {
  const ids = new Set(notes.map((n) => n.id));
  const byIdentifier = buildIdentifierIndex(notes);
  const edges: NoteEdge[] = [];

  // A→B（AがBを引用）は「AのreferencesにB」「BのcitationsにA」のどちらからでも分かる。
  // 片方の論文だけ取得に成功している場合でも辺を拾えるよう、両方を見て重複を除く。
  const citationKeys = new Set<string>();
  const addCitation = (from: string | undefined, to: string | undefined) => {
    if (!from || !to || from === to) return;
    const key = `${from}>${to}`;
    if (citationKeys.has(key)) return;
    citationKeys.add(key);
    edges.push({ from, to, kind: "citation", weight: 1 });
  };

  for (const note of notes) {
    for (const ref of note.referenceIds ?? []) addCitation(note.id, byIdentifier.get(ref));
    for (const citing of note.citationIds ?? []) addCitation(byIdentifier.get(citing), note.id);
  }

  const manualKeys = new Set<string>();
  for (const note of notes) {
    for (const other of note.manualLinks) {
      if (other === note.id || !ids.has(other)) continue;
      const key = undirectedKey(note.id, other);
      if (manualKeys.has(key)) continue;
      manualKeys.add(key);
      edges.push({ from: note.id, to: other, kind: "manual", weight: 1 });
    }
  }

  if (options.includeTags) {
    for (let i = 0; i < notes.length; i++) {
      for (let j = i + 1; j < notes.length; j++) {
        const shared = notes[i].tags.filter((t) => notes[j].tags.includes(t)).length;
        if (shared > 0) {
          edges.push({ from: notes[i].id, to: notes[j].id, kind: "tag", weight: shared });
        }
      }
    }
  }

  return edges;
}

export type LaidOutNode = { id: string; x: number; y: number };

const GRAVITY = 0.6;

// 配置結果を縦横同じ倍率で拡大縮小し、枠の中央に収める（縦横で倍率を変えると距離の比が歪むため）。
function fitToBounds(
  xs: number[],
  ys: number[],
  { width, height, padding }: { width: number; height: number; padding: number },
) {
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const availW = width - 2 * padding;
  const availH = height - 2 * padding;
  const scale = Math.min(spanX > 0 ? availW / spanX : Infinity, spanY > 0 ? availH / spanY : Infinity, 1.5);
  const s = Number.isFinite(scale) ? scale : 1;
  const offsetX = padding + (availW - spanX * s) / 2;
  const offsetY = padding + (availH - spanY * s) / 2;
  for (let i = 0; i < xs.length; i++) {
    xs[i] = offsetX + (xs[i] - minX) * s;
    ys[i] = offsetY + (ys[i] - minY) * s;
  }
}

// 依存ライブラリを増やさないための、素朴な力学モデル（Fruchterman–Reingold）。
// ノートは多くても数百件程度の想定なので O(n^2) の反発計算で十分。
// 乱数を使わず初期配置を円周上に決めるため、同じ入力なら毎回同じ配置になる
// （開くたびにノートの位置が変わると「どこに何があったか」を覚えられないため）。
export function layoutGraph(
  ids: string[],
  edges: NoteEdge[],
  { width, height, iterations = 300, padding = 40 }: {
    width: number;
    height: number;
    iterations?: number;
    padding?: number;
  },
): LaidOutNode[] {
  const n = ids.length;
  if (n === 0) return [];

  const cx = width / 2;
  const cy = height / 2;
  if (n === 1) return [{ id: ids[0], x: cx, y: cy }];

  const index = new Map(ids.map((id, i) => [id, i]));
  const radius = Math.min(width, height) / 2 - padding;
  const xs = ids.map((_, i) => cx + radius * Math.cos((2 * Math.PI * i) / n));
  const ys = ids.map((_, i) => cy + radius * Math.sin((2 * Math.PI * i) / n));

  const area = (width - 2 * padding) * (height - 2 * padding);
  const k = Math.sqrt(area / n);

  // タグ由来の辺は引用・手動リンクより弱く引き合わせる（タグだけで密集しすぎないように）。
  const springs = edges
    .map((e) => ({
      a: index.get(e.from),
      b: index.get(e.to),
      strength: e.kind === "tag" ? 0.3 * Math.min(e.weight, 3) : 1,
    }))
    .filter((s): s is { a: number; b: number; strength: number } => s.a !== undefined && s.b !== undefined);

  let temperature = Math.min(width, height) / 10;
  const cooling = temperature / (iterations + 1);

  for (let iter = 0; iter < iterations; iter++) {
    const dx = new Array<number>(n).fill(0);
    const dy = new Array<number>(n).fill(0);

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let ddx = xs[i] - xs[j];
        let ddy = ys[i] - ys[j];
        let dist = Math.hypot(ddx, ddy);
        if (dist < 0.01) {
          // 完全に重なったノードは決定的な方向へ少しずらす
          ddx = 0.01 * (i - j);
          ddy = 0.01;
          dist = Math.hypot(ddx, ddy);
        }
        const force = (k * k) / dist;
        dx[i] += (ddx / dist) * force;
        dy[i] += (ddy / dist) * force;
        dx[j] -= (ddx / dist) * force;
        dy[j] -= (ddy / dist) * force;
      }
    }

    for (const { a, b, strength } of springs) {
      const ddx = xs[a] - xs[b];
      const ddy = ys[a] - ys[b];
      const dist = Math.max(Math.hypot(ddx, ddy), 0.01);
      const force = ((dist * dist) / k) * strength;
      dx[a] -= (ddx / dist) * force;
      dy[a] -= (ddy / dist) * force;
      dx[b] += (ddx / dist) * force;
      dy[b] += (ddy / dist) * force;
    }

    // どこにもつながっていないノートが遠くへ離れていかないよう、中心へ弱く引き戻す。
    for (let i = 0; i < n; i++) {
      dx[i] += (cx - xs[i]) * GRAVITY;
      dy[i] += (cy - ys[i]) * GRAVITY;
    }

    // 計算中は枠で切り詰めない（枠に押し付けると端にノードが溜まるため）。最後にまとめて枠へ収める。
    for (let i = 0; i < n; i++) {
      const disp = Math.hypot(dx[i], dy[i]);
      if (disp > 0) {
        const step = Math.min(disp, temperature);
        xs[i] += (dx[i] / disp) * step;
        ys[i] += (dy[i] / disp) * step;
      }
    }

    temperature -= cooling;
  }

  fitToBounds(xs, ys, { width, height, padding });
  return ids.map((id, i) => ({ id, x: xs[i], y: ys[i] }));
}
