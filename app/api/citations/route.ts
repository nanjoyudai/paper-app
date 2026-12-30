import { NextRequest, NextResponse } from "next/server";
import { parseLimit } from "../related-papers-limit";
import { citationsPerYearScore, parseSortBy, type SortBy } from "../related-papers-sort";
import { requireSameOrigin } from "../require-same-origin";
import { fetchCitations, type RelatedPaper } from "../s2-citations";

export type { RelatedPaper };

function compareByDate(a: RelatedPaper, b: RelatedPaper, direction: "asc" | "desc"): number {
  if (!a.publicationDate) return 1;
  if (!b.publicationDate) return -1;
  const diff = a.publicationDate.localeCompare(b.publicationDate);
  return direction === "asc" ? diff : -diff;
}

// citationsのデータには類似度がないため、citations一覧では"similarity"は
// citationCountと同じ扱いにフォールバックする。
function selectTopN(papers: RelatedPaper[], limit: number, sortBy: SortBy): RelatedPaper[] {
  if (sortBy === "newest") {
    return [...papers].sort((a, b) => compareByDate(a, b, "desc")).slice(0, limit);
  }

  if (sortBy === "oldest") {
    return [...papers].sort((a, b) => compareByDate(a, b, "asc")).slice(0, limit);
  }

  if (sortBy === "citationsPerYear") {
    const topByRate = [...papers]
      .sort(
        (a, b) =>
          citationsPerYearScore(b.citationCount, b.publicationDate) -
          citationsPerYearScore(a.citationCount, a.publicationDate),
      )
      .slice(0, limit);

    return topByRate.sort((a, b) => compareByDate(a, b, "asc"));
  }

  // citationCount（デフォルト）・similarity（フォールバック）:
  // 被引用数が多い論文ほど重要度が高いと見なして上位N件を選び、
  // 見やすさのために公開日の昇順（古い順）に並べ替える。
  const topByCitationCount = [...papers]
    .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
    .slice(0, limit);

  return topByCitationCount.sort((a, b) => compareByDate(a, b, "asc"));
}

export async function GET(request: NextRequest) {
  const blocked = requireSameOrigin(request);
  if (blocked) return blocked;

  const arxivId = request.nextUrl.searchParams.get("arxivId")?.trim();
  const limit = parseLimit(request.nextUrl.searchParams.get("limit"));
  const sortBy = parseSortBy(request.nextUrl.searchParams.get("sortBy"));

  if (!arxivId) {
    return NextResponse.json({ error: "arxivIdを指定してください" }, { status: 400 });
  }

  const result = await fetchCitations(arxivId);

  if (result.status === 404) {
    return NextResponse.json({ error: "この論文の引用情報は見つかりませんでした" }, { status: 404 });
  }

  if (result.status === 429) {
    return NextResponse.json(
      { error: "Semantic Scholar APIのリクエスト上限に達しました。しばらく待って再試行してください" },
      { status: 429 },
    );
  }

  if (result.status !== 200) {
    return NextResponse.json({ error: "引用情報の取得に失敗しました" }, { status: 502 });
  }

  const references = selectTopN(result.references, limit, sortBy);
  const citations = selectTopN(result.citations, limit, sortBy);

  return NextResponse.json({ references, citations });
}
