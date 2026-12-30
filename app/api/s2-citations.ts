import { cachedFetch } from "./semantic-scholar-cache";
import { getCachedCitations, upsertCitations } from "../lib/db/queries";

// 引用関係（references/citations）の取得を、/api/citations と /api/paper-links で共有する。
// 両者が同じURL・同じDBキャッシュを使うことで、引用関係を開いた論文をノートに追加しても
// （またはその逆でも）Semantic Scholarへ二重にリクエストしない。

const SEMANTIC_SCHOLAR_API_URL = "https://api.semanticscholar.org/graph/v1/paper/arXiv:";

const FIELDS = [
  "title",
  "publicationDate",
  "externalIds",
  "references.title",
  "references.publicationDate",
  "references.externalIds",
  "references.citationCount",
  "citations.title",
  "citations.publicationDate",
  "citations.externalIds",
  "citations.citationCount",
].join(",");

export type RelatedPaper = {
  title: string;
  publicationDate: string | null;
  arxivId: string | null;
  citationCount: number | null;
};

type SemanticScholarPaper = {
  // paperIdはfieldsで指定しなくてもS2 APIが常に返す値。DBキャッシュのedge一意キーに使う。
  paperId?: string;
  title: string;
  publicationDate: string | null;
  externalIds?: { ArXiv?: string };
  citationCount?: number | null;
};

type SemanticScholarResponse = {
  title: string;
  publicationDate: string | null;
  references?: SemanticScholarPaper[];
  citations?: SemanticScholarPaper[];
};

function toRelatedPaper(paper: SemanticScholarPaper): RelatedPaper {
  return {
    title: paper.title,
    publicationDate: paper.publicationDate,
    arxivId: paper.externalIds?.ArXiv ?? null,
    citationCount: paper.citationCount ?? null,
  };
}

export type CitationsResult =
  | { status: 200; references: RelatedPaper[]; citations: RelatedPaper[] }
  | { status: 404 | 429 | 502 };

// DBキャッシュ（TTL内）→ Semantic Scholar（メモリキャッシュ・429リトライ付き）の順に引き、
// 取得できた場合はDBへ書き戻す。全件を返し、絞り込み・並び替えは呼び出し側で行う。
export async function fetchCitations(arxivId: string): Promise<CitationsResult> {
  const cached = await getCachedCitations(arxivId).catch((err) => {
    console.error("Failed to read citations DB cache", err);
    return null;
  });

  if (cached) {
    return { status: 200, ...cached };
  }

  const { status, data } = await cachedFetch<SemanticScholarResponse>(
    `${SEMANTIC_SCHOLAR_API_URL}${arxivId}?fields=${FIELDS}`,
  );

  if (status === 404 || status === 429) return { status };
  if (status !== 200) return { status: 502 };

  await upsertCitations(
    arxivId,
    data.title,
    data.publicationDate,
    data.references ?? [],
    data.citations ?? [],
  ).catch((err) => {
    console.error("Failed to persist citations to DB cache", err);
  });

  return {
    status: 200,
    references: (data.references ?? []).map(toRelatedPaper),
    citations: (data.citations ?? []).map(toRelatedPaper),
  };
}
