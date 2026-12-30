// Paper.id は arXiv の abs URL (例: https://arxiv.org/abs/2201.00978v1) なので、
// バージョン番号を除いたarXiv ID部分だけを取り出す。
export function extractArxivId(paperId: string): string | null {
  const match = paperId.match(/abs\/([^/]+)$/);
  if (!match) return null;
  return match[1].replace(/v\d+$/, "");
}

// 新形式（例: 2201.00978）と旧形式（例: hep-th/9901001、math.GT/0309136）のarXiv ID。
const NEW_STYLE_ID = /^\d{4}\.\d{4,5}$/;
const OLD_STYLE_ID = /^[a-z-]+(?:\.[A-Z]{2})?\/\d{7}$/;

// ユーザーが貼り付けたarXivのID・URLから、バージョン番号を除いたarXiv IDを取り出す。
// 受け付ける例: "2201.00978", "2201.00978v2", "arXiv:2201.00978",
// "https://arxiv.org/abs/2201.00978v1", "https://arxiv.org/pdf/2201.00978v1.pdf",
// "https://arxiv.org/abs/hep-th/9901001"。認識できない場合はnull。
export function parseArxivInput(input: string): string | null {
  let s = input.trim();
  if (s.length === 0) return null;

  s = s.replace(/^arxiv:/i, "");

  const urlMatch = s.match(/arxiv\.org\/(?:abs|pdf|html)\/(.+)$/i);
  if (urlMatch) {
    s = urlMatch[1];
  }

  s = s
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .replace(/\.pdf$/i, "")
    .replace(/v\d+$/, "");

  if (NEW_STYLE_ID.test(s) || OLD_STYLE_ID.test(s)) return s;
  return null;
}
