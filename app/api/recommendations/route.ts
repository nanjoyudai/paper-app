import { NextRequest, NextResponse } from "next/server";
import { cachedFetch } from "../semantic-scholar-cache";
import { ALLOWED_LIMITS, parseLimit } from "../related-papers-limit";
import { citationsPerYearScore, parseSortBy } from "../related-papers-sort";
import { requireSameOrigin } from "../require-same-origin";
import type { RelatedPaper } from "../citations/route";
import { getCachedRecommendations, upsertRecommendations } from "../../lib/db/queries";

const SEMANTIC_SCHOLAR_RECOMMENDATIONS_URL =
  "https://api.semanticscholar.org/recommendations/v1/papers/forpaper/arXiv:";

const FIELDS = "title,publicationDate,externalIds,citationCount";

// limitの値に関わらず、上限まで一度だけ取得してサーバー側キャッシュに乗せる。
// 表示件数を切り替えるたびにSemantic Scholarへ再リクエストしないための工夫。
const MAX_UPSTREAM_LIMIT = Math.max(...ALLOWED_LIMITS);

type RecommendedPaper = {
  // paperIdはfieldsで指定しなくてもS2 APIが常に返す値。DBキャッシュのedge一意キーに使う。
  paperId?: string;
  title: string;
  publicationDate: string | null;
  externalIds?: { ArXiv?: string };
  citationCount?: number | null;
};

type SemanticScholarRecommendationsResponse = {
  recommendedPapers?: RecommendedPaper[];
};

function compareByDate(a: RelatedPaper, b: RelatedPaper, direction: "asc" | "desc"): number {
  if (!a.publicationDate) return 1;
  if (!b.publicationDate) return -1;
  const diff = a.publicationDate.localeCompare(b.publicationDate);
  return direction === "asc" ? diff : -diff;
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

  // DBキャッシュがTTL内で新鮮なら、Semantic Scholarへは一切アクセスしない。
  const cachedCandidates = await getCachedRecommendations(arxivId).catch((err) => {
    console.error("Failed to read recommendations DB cache", err);
    return null;
  });

  let candidates: RelatedPaper[];

  if (cachedCandidates) {
    candidates = cachedCandidates;
  } else {
    const { status, data } = await cachedFetch<SemanticScholarRecommendationsResponse>(
      `${SEMANTIC_SCHOLAR_RECOMMENDATIONS_URL}${arxivId}?fields=${FIELDS}&limit=${MAX_UPSTREAM_LIMIT}`,
    );

    if (status === 404) {
      return NextResponse.json({ error: "この論文の類似論文は見つかりませんでした" }, { status: 404 });
    }

    if (status === 429) {
      return NextResponse.json(
        { error: "Semantic Scholar APIのリクエスト上限に達しました。しばらく待って再試行してください" },
        { status: 429 },
      );
    }

    if (status !== 200) {
      return NextResponse.json({ error: "類似論文の取得に失敗しました" }, { status: 502 });
    }

    await upsertRecommendations(arxivId, data.recommendedPapers ?? []).catch((err) => {
      console.error("Failed to persist recommendations to DB cache", err);
    });

    candidates = (data.recommendedPapers ?? []).map((paper) => ({
      title: paper.title,
      publicationDate: paper.publicationDate,
      arxivId: paper.externalIds?.ArXiv ?? null,
      citationCount: paper.citationCount ?? null,
    }));
  }

  // Semantic Scholarのrecommendationsは元々「類似度順」に返ってくる。
  // "similarity"以外が選ばれた場合は、取得済みの候補（上位MAX_UPSTREAM_LIMIT件）をその条件で並べ替える。
  let sorted = candidates;
  if (sortBy === "newest") {
    sorted = [...candidates].sort((a, b) => compareByDate(a, b, "desc"));
  } else if (sortBy === "oldest") {
    sorted = [...candidates].sort((a, b) => compareByDate(a, b, "asc"));
  } else if (sortBy === "citationCount") {
    sorted = [...candidates].sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0));
  } else if (sortBy === "citationsPerYear") {
    sorted = [...candidates].sort(
      (a, b) =>
        citationsPerYearScore(b.citationCount, b.publicationDate) -
        citationsPerYearScore(a.citationCount, a.publicationDate),
    );
  }

  return NextResponse.json({ recommendations: sorted.slice(0, limit) });
}
