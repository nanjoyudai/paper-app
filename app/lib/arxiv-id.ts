// Paper.id は arXiv の abs URL (例: https://arxiv.org/abs/2201.00978v1) なので、
// バージョン番号を除いたarXiv ID部分だけを取り出す。
export function extractArxivId(paperId: string): string | null {
  const match = paperId.match(/abs\/([^/]+)$/);
  if (!match) return null;
  return match[1].replace(/v\d+$/, "");
}
