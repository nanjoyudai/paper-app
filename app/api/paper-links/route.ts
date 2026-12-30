import { NextRequest, NextResponse } from "next/server";
import { cachedFetch } from "../semantic-scholar-cache";
import { requireSameOrigin } from "../require-same-origin";
import { identifiersOf, type S2Ref } from "../s2-identifiers";
import { parseArxivInput } from "../../lib/arxiv-id";
import { normalizeDoi } from "../../lib/paper-id";

const SEMANTIC_SCHOLAR_API_URL = "https://api.semanticscholar.org/graph/v1/paper/";
// 識別子だけあれば足りるため、title等は取らずレスポンスを小さくする。
// externalIdsはこの論文自身の識別子。arXiv版と出版版をS2は1つの論文にまとめているため、
// arXiv IDから出版版のDOI（またはその逆）が分かり、ノートの重複判定に使える。
const FIELDS = "externalIds,references.externalIds,citations.externalIds";

type S2Response = S2Ref & { references?: S2Ref[]; citations?: S2Ref[] };

// 読書ノート同士の引用関係を手元で計算するため、ある論文（arXiv IDまたはDOI）の
// 引用先/引用元の識別子を、上位N件に絞らず全件返す。
// /api/citationsのDBキャッシュはDOIを保存していない（arXiv IDのみ）ため、ここでは使わず
// Semantic Scholarのメモリキャッシュ付き取得（semantic-scholar-cache.ts）だけを通す。
export async function GET(request: NextRequest) {
  const blocked = requireSameOrigin(request);
  if (blocked) return blocked;

  const arxivParam = request.nextUrl.searchParams.get("arxivId");
  const doiParam = request.nextUrl.searchParams.get("doi");
  const arxivId = arxivParam ? parseArxivInput(arxivParam) : null;
  const doi = doiParam ? normalizeDoi(doiParam) : null;

  const s2Key = arxivId ? `arXiv:${arxivId}` : doi ? `DOI:${doi}` : null;
  if (!s2Key) {
    return NextResponse.json({ error: "arxivIdかdoiを指定してください" }, { status: 400 });
  }

  const { status, data } = await cachedFetch<S2Response>(`${SEMANTIC_SCHOLAR_API_URL}${s2Key}?fields=${FIELDS}`);

  if (status === 404) {
    // Semantic Scholarに未登録の論文（投稿直後・国内の学会論文など）。引用関係は「無い」として扱う。
    return NextResponse.json({ self: { arxivId, doi }, referenceIds: [], citationIds: [] });
  }

  if (status === 429) {
    return NextResponse.json(
      { error: "Semantic Scholar APIのリクエスト上限に達しました。しばらく待って再試行してください" },
      { status: 429 },
    );
  }

  if (status !== 200) {
    return NextResponse.json({ error: "引用情報の取得に失敗しました" }, { status: 502 });
  }

  const selfArxiv = data.externalIds?.ArXiv ? parseArxivInput(data.externalIds.ArXiv) : null;
  const selfDoi = data.externalIds?.DOI ? normalizeDoi(data.externalIds.DOI) : null;

  return NextResponse.json({
    // arXiv論文に付くarXiv自身のDOI（10.48550/arxiv.*）は出版版ではないので、doiとしては採らない。
    self: {
      arxivId: arxivId ?? selfArxiv,
      doi: doi ?? (selfDoi && !selfDoi.startsWith("10.48550/") ? selfDoi : null),
    },
    referenceIds: identifiersOf(data.references ?? []),
    citationIds: identifiersOf(data.citations ?? []),
  });
}
