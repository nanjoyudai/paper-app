import { NextRequest, NextResponse } from "next/server";
import { requireSameOrigin } from "../require-same-origin";
import { fetchCitations } from "../s2-citations";

function arxivIdsOf(papers: { arxivId: string | null }[]): string[] {
  return Array.from(
    new Set(papers.map((p) => p.arxivId?.replace(/v\d+$/, "")).filter((id): id is string => Boolean(id))),
  );
}

// 読書ノート同士の引用関係を手元で計算するため、ある論文の引用先/引用元のうち
// arXiv IDを持つものだけを（上位N件に絞らず）全件返す。
export async function GET(request: NextRequest) {
  const blocked = requireSameOrigin(request);
  if (blocked) return blocked;

  const arxivId = request.nextUrl.searchParams.get("arxivId")?.trim();
  if (!arxivId) {
    return NextResponse.json({ error: "arxivIdを指定してください" }, { status: 400 });
  }

  const result = await fetchCitations(arxivId);

  if (result.status === 404) {
    // Semantic Scholarに未登録の論文（投稿直後など）。引用関係は「無い」として扱える。
    return NextResponse.json({ referenceArxivIds: [], citationArxivIds: [] });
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

  return NextResponse.json({
    referenceArxivIds: arxivIdsOf(result.references),
    citationArxivIds: arxivIdsOf(result.citations),
  });
}
