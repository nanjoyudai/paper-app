// Crossref REST API（https://api.crossref.org、APIキー不要）からDOIの書誌情報を取る。
// arXivに無い学術誌・学会論文（例: 共感覚研究の大半）を読書ノートに追加するために使う。

const CROSSREF_API_URL = "https://api.crossref.org/works/";
// Crossrefは連絡先付きのUser-Agentを推奨しているが、個人のメールアドレスは送らず、
// アプリのURLで識別できるようにする。
const USER_AGENT = "paper-app/0.1 (https://paper-app-mu.vercel.app)";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export type CrossrefPaper = {
  doi: string;
  title: string;
  authors: string[];
  published: string | null;
  venue: string | null;
  summary: string | null;
  link: string;
};

type CrossrefAuthor = { given?: string; family?: string; name?: string };
type CrossrefDate = { "date-parts"?: (number | null)[][] };
type CrossrefWork = {
  DOI: string;
  title?: string[];
  author?: CrossrefAuthor[];
  issued?: CrossrefDate;
  published?: CrossrefDate;
  "published-print"?: CrossrefDate;
  "published-online"?: CrossrefDate;
  "container-title"?: string[];
  abstract?: string;
  URL?: string;
};

const cache = new Map<string, { expiresAt: number; value: CrossrefPaper | null }>();

function formatAuthor(a: CrossrefAuthor): string | null {
  if (a.name) return a.name;
  const parts = [a.given, a.family].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : null;
}

// "date-parts"は[[年, 月, 日]]で、月・日が欠けることがある。欠けた部分を1で埋めると
// 「2023/1/1」のように実在しない精度で表示されてしまうため、"2023" / "2023-05" / 完全な日付の
// いずれかで、分かっている精度のまま返す（表示はmodel.tsのformatPublished）。
export function crossrefDateToIso(date: CrossrefDate | undefined): string | null {
  const parts = date?.["date-parts"]?.[0];
  const [year, month, day] = parts ?? [];
  if (!year) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (!month) return String(year);
  if (!day) return `${year}-${pad(month)}`;
  return `${year}-${pad(month)}-${pad(day)}T00:00:00Z`;
}

// abstractはJATS XML（<jats:p>など）で返るため、タグを除いて平文にする。
export function stripJats(text: string): string {
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^abstract\s*/i, "");
}

export function parseCrossrefWork(work: CrossrefWork): CrossrefPaper | null {
  const title = work.title?.[0]?.replace(/\s+/g, " ").trim();
  if (!title) return null;
  const doi = work.DOI.toLowerCase();
  return {
    doi,
    title,
    authors: (work.author ?? []).map(formatAuthor).filter((a): a is string => a !== null),
    published:
      crossrefDateToIso(work.issued) ??
      crossrefDateToIso(work.published) ??
      crossrefDateToIso(work["published-print"]) ??
      crossrefDateToIso(work["published-online"]),
    venue: work["container-title"]?.[0] ?? null,
    summary: work.abstract ? stripJats(work.abstract) || null : null,
    link: `https://doi.org/${doi}`,
  };
}

export async function fetchCrossrefWork(
  doi: string,
): Promise<{ status: "ok"; paper: CrossrefPaper } | { status: "not_found" | "error" }> {
  const cached = cache.get(doi);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value ? { status: "ok", paper: cached.value } : { status: "not_found" };
  }

  let res: Response;
  try {
    res = await fetch(`${CROSSREF_API_URL}${encodeURIComponent(doi)}`, {
      headers: { "User-Agent": USER_AGENT },
      next: { revalidate: CACHE_TTL_MS / 1000 },
    });
  } catch (err) {
    console.error("[crossref-client] request failed", err);
    return { status: "error" };
  }

  if (res.status === 404) {
    cache.set(doi, { expiresAt: Date.now() + CACHE_TTL_MS, value: null });
    return { status: "not_found" };
  }
  if (!res.ok) {
    console.error(`[crossref-client] ${res.status} for ${doi}`);
    return { status: "error" };
  }

  const json = (await res.json()) as { message?: CrossrefWork };
  const paper = json.message ? parseCrossrefWork(json.message) : null;
  cache.set(doi, { expiresAt: Date.now() + CACHE_TTL_MS, value: paper });
  return paper ? { status: "ok", paper } : { status: "not_found" };
}
