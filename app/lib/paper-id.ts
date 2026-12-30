import { parseArxivInput } from "./arxiv-id";

// 読書ノートの追加欄に貼られた文字列を、arXiv IDかDOIとして解釈する。
// 共感覚研究のように主要な論文がarXivに無い分野でも使えるよう、DOIも受け付ける。

export type PaperRef = { kind: "arxiv"; arxivId: string } | { kind: "doi"; doi: string };

// DOIは "10.<登録者コード>/<任意の文字列>"。大文字小文字を区別しない仕様なので小文字に揃える。
const DOI_PATTERN = /^10\.\d{4,9}\/\S+$/;

export function normalizeDoi(input: string): string | null {
  let s = input.trim();
  s = s.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "");
  try {
    s = decodeURIComponent(s);
  } catch {
    // %を含むがURLエンコードではない文字列はそのまま扱う
  }
  s = s.replace(/[.,;]+$/, "").toLowerCase();
  return DOI_PATTERN.test(s) ? s : null;
}

export function parsePaperInput(input: string): PaperRef | null {
  const doi = normalizeDoi(input);
  if (doi) return { kind: "doi", doi };
  const arxivId = parseArxivInput(input);
  if (arxivId) return { kind: "arxiv", arxivId };
  return null;
}

// ノートのキー。arXiv論文は従来通りarXiv IDそのもの（既存ノート・検索画面との互換のため）、
// DOIのみの論文は "doi:<doi>"、どちらも無い手入力の論文は "manual:<ランダム>"。
export function noteKeyForDoi(doi: string): string {
  return `doi:${doi}`;
}

// 引用関係の照合に使う識別子の集合。同じ論文がarXiv版とDOIの両方を持つことがあるため、
// 1つのノートは複数の識別子を持ちうる（arXiv ID はそのまま、DOIは "doi:" 付き）。
export function paperIdentifiers(ids: { arxivId: string | null; doi: string | null }): string[] {
  const result: string[] = [];
  if (ids.arxivId) result.push(ids.arxivId);
  if (ids.doi) result.push(noteKeyForDoi(ids.doi));
  return result;
}
