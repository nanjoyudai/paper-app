import { parseArxivInput } from "../lib/arxiv-id";
import { normalizeDoi, paperIdentifiers } from "../lib/paper-id";

export type S2Ref = { externalIds?: { ArXiv?: string; DOI?: string } | null };

// 各論文のarXiv IDとDOIを両方とも識別子として返す（paperIdentifiersと同じ形式）。
// arXiv版とDOIの両方を持つ論文を、ノート側がどちらで登録していても照合できるようにするため。
export function identifiersOf(papers: S2Ref[]): string[] {
  const ids = new Set<string>();
  for (const p of papers) {
    const arxivId = p.externalIds?.ArXiv ? parseArxivInput(p.externalIds.ArXiv) : null;
    const doi = p.externalIds?.DOI ? normalizeDoi(p.externalIds.DOI) : null;
    for (const id of paperIdentifiers({ arxivId, doi })) ids.add(id);
  }
  return Array.from(ids);
}
