import { NextRequest, NextResponse } from "next/server";
import { fetchArxiv } from "../arxiv-client";
import { parseArxivFeed } from "../arxiv-parse";
import { fetchCrossrefWork } from "../crossref-client";
import { requireSameOrigin } from "../require-same-origin";
import { extractArxivId } from "../../lib/arxiv-id";
import { upsertSearchResults } from "../../lib/db/queries";
import { parsePaperInput } from "../../lib/paper-id";

const ARXIV_API_URL = "https://export.arxiv.org/api/query";

export type PaperMetadata = {
  arxivId: string | null;
  doi: string | null;
  title: string;
  authors: string[];
  published: string | null;
  venue: string | null;
  summary: string | null;
  link: string;
};

// arXiv ID/URL、またはDOI/doi.orgのURLを1つ受け取り、その論文のメタデータを返す
// （読書ノートへの貼り付け追加用）。arXivはarXiv API、DOIはCrossrefから取る。
export async function GET(request: NextRequest) {
  const blocked = requireSameOrigin(request);
  if (blocked) return blocked;

  // qが正式なパラメータ。arxivIdは初期実装との互換のため残している。
  const input = request.nextUrl.searchParams.get("q") ?? request.nextUrl.searchParams.get("arxivId") ?? "";
  const ref = parsePaperInput(input);
  if (!ref) {
    return NextResponse.json(
      { error: "arXivのID・URL（例: 1706.03762）か、DOI（例: 10.1016/j.cortex.2017.02.004）を指定してください" },
      { status: 400 },
    );
  }

  if (ref.kind === "doi") {
    const result = await fetchCrossrefWork(ref.doi);
    if (result.status === "not_found") {
      return NextResponse.json(
        { error: `DOI「${ref.doi}」の論文がCrossrefに見つかりませんでした。手入力で追加してください` },
        { status: 404 },
      );
    }
    if (result.status !== "ok") {
      return NextResponse.json({ error: "Crossref APIへのリクエストに失敗しました" }, { status: 502 });
    }
    const paper: PaperMetadata = { arxivId: null, ...result.paper };
    return NextResponse.json({ paper });
  }

  const arxivId = ref.arxivId;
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
  const entry = papers.find((p) => extractArxivId(p.id) === arxivId);
  if (!entry) {
    return NextResponse.json({ error: `arXiv ID「${arxivId}」の論文が見つかりませんでした` }, { status: 404 });
  }

  await upsertSearchResults([
    {
      arxivId,
      title: entry.title,
      summary: entry.summary,
      published: entry.published,
      link: entry.link,
      authorNames: entry.authors,
    },
  ]).catch((err) => {
    console.error("Failed to persist paper to DB cache", err);
  });

  const paper: PaperMetadata = {
    arxivId,
    doi: null,
    title: entry.title,
    authors: entry.authors,
    published: entry.published,
    venue: null,
    summary: entry.summary,
    link: entry.link,
  };
  return NextResponse.json({ paper });
}
