import { NextRequest, NextResponse } from "next/server";
import { fetchArxiv } from "../arxiv-client";
import { parseArxivFeed, type Paper } from "../arxiv-parse";
import { requireSameOrigin } from "../require-same-origin";
import { extractArxivId } from "../../lib/arxiv-id";
import { upsertSearchResults } from "../../lib/db/queries";

const ARXIV_API_URL = "https://export.arxiv.org/api/query";
const PAGE_SIZE = 20;
const MAX_START = 1000;

export type { Paper };

const OPERATORS = ["AND", "OR"] as const;
type Operator = (typeof OPERATORS)[number];

const SORT_BY_VALUES = ["relevance", "lastUpdatedDate", "submittedDate"] as const;
type SortBy = (typeof SORT_BY_VALUES)[number];

const SORT_ORDER_VALUES = ["descending", "ascending"] as const;
type SortOrder = (typeof SORT_ORDER_VALUES)[number];

export async function GET(request: NextRequest) {
  const blocked = requireSameOrigin(request);
  if (blocked) return blocked;

  const searchParams = request.nextUrl.searchParams;

  const terms = searchParams
    .getAll("term")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);

  if (terms.length === 0) {
    return NextResponse.json({ error: "検索キーワード(term)を1つ以上指定してください" }, { status: 400 });
  }

  const operatorParam = searchParams.get("operator");
  const operator: Operator = OPERATORS.includes(operatorParam as Operator)
    ? (operatorParam as Operator)
    : "AND";

  const sortByParam = searchParams.get("sortBy");
  const sortBy: SortBy = SORT_BY_VALUES.includes(sortByParam as SortBy)
    ? (sortByParam as SortBy)
    : "relevance";

  const sortOrderParam = searchParams.get("sortOrder");
  const sortOrder: SortOrder = SORT_ORDER_VALUES.includes(sortOrderParam as SortOrder)
    ? (sortOrderParam as SortOrder)
    : "descending";

  const startParam = Number(searchParams.get("start"));
  const start = Number.isFinite(startParam) ? Math.min(Math.max(0, startParam), MAX_START) : 0;

  const searchQuery = terms.map((t) => `all:${t}`).join(` ${operator} `);

  const params = new URLSearchParams({
    search_query: searchQuery,
    start: String(start),
    max_results: String(PAGE_SIZE),
    sortBy,
    sortOrder,
  });

  const { ok, xml } = await fetchArxiv(`${ARXIV_API_URL}?${params.toString()}`);

  if (!ok) {
    return NextResponse.json({ error: "arXiv APIへのリクエストに失敗しました" }, { status: 502 });
  }

  const { papers, totalResults } = parseArxivFeed(xml);

  // 検索結果をpapers/authorsテーブルにも保存しておき、引用関係・類似論文のDBキャッシュが
  // 参照する中心論文の行を用意する。DBが未設定/エラーでも検索自体は失敗させない。
  const upsertable = papers
    .map((p) => {
      const arxivId = extractArxivId(p.id);
      return arxivId ? { arxivId, title: p.title, summary: p.summary, published: p.published, link: p.link, authorNames: p.authors } : null;
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  await upsertSearchResults(upsertable).catch((err) => {
    console.error("Failed to persist search results to DB cache", err);
  });

  return NextResponse.json({ papers, totalResults, start });
}
