import { NextRequest, NextResponse } from "next/server";
import { fetchArxiv } from "../arxiv-client";
import { parseArxivFeed } from "../arxiv-parse";
import { requireSameOrigin } from "../require-same-origin";
import { extractArxivId, parseArxivInput } from "../../lib/arxiv-id";
import { upsertSearchResults } from "../../lib/db/queries";

const ARXIV_API_URL = "https://export.arxiv.org/api/query";

// arXiv IDまたはURLを1つ受け取り、その論文のメタデータを返す（読書ノートへのURL貼り付け追加用）。
export async function GET(request: NextRequest) {
  const blocked = requireSameOrigin(request);
  if (blocked) return blocked;

  const arxivId = parseArxivInput(request.nextUrl.searchParams.get("arxivId") ?? "");
  if (!arxivId) {
    return NextResponse.json(
      { error: "arXivのID（例: 1706.03762）かURLを指定してください" },
      { status: 400 },
    );
  }

  const params = new URLSearchParams({ id_list: arxivId, max_results: "1" });
  const { ok, xml } = await fetchArxiv(`${ARXIV_API_URL}?${params.toString()}`);
  if (!ok) {
    return NextResponse.json({ error: "arXiv APIへのリクエストに失敗しました" }, { status: 502 });
  }

  let papers;
  try {
    papers = parseArxivFeed(xml).papers;
  } catch (err) {
    console.error("Failed to parse arXiv response", err);
    return NextResponse.json({ error: "arXivのレスポンスを解釈できませんでした" }, { status: 502 });
  }

  // 存在しないIDを指定すると、arXivはエラー内容を書いたentryを返すことがあるため、
  // 実際に要求したIDのentryかどうかで判定する。
  const paper = papers.find((p) => extractArxivId(p.id) === arxivId);
  if (!paper) {
    return NextResponse.json({ error: `arXiv ID「${arxivId}」の論文が見つかりませんでした` }, { status: 404 });
  }

  await upsertSearchResults([
    {
      arxivId,
      title: paper.title,
      summary: paper.summary,
      published: paper.published,
      link: paper.link,
      authorNames: paper.authors,
    },
  ]).catch((err) => {
    console.error("Failed to persist paper to DB cache", err);
  });

  return NextResponse.json({ arxivId, paper });
}
