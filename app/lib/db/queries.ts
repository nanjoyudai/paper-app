import { eq, inArray, sql } from "drizzle-orm";
import { getDb } from "./client";
import { authors, citations, paperAuthors, papers, recommendations } from "./schema";

const DAY_MS = 24 * 60 * 60 * 1000;

// メタデータ(title/summary/publishedAt)はarXiv側でほぼ不変のため長めに、
// citations/recommendationsは被引用数などが変わりうるので短めに設定する。
export const CITATIONS_TTL_MS = 7 * DAY_MS;
export const RECOMMENDATIONS_TTL_MS = 7 * DAY_MS;

export type RelatedPaperRow = {
  title: string;
  publicationDate: string | null;
  arxivId: string | null;
  citationCount: number | null;
};

// S2レスポンスに含まれる引用/被引用/類似論文1件分の生データ。
// paperIdはfieldsで指定しなくてもS2 APIが常に返す値で、DB上のedgeの一意キーとして使う。
export type S2RelatedPaperRaw = {
  paperId?: string | null;
  title: string;
  publicationDate: string | null;
  externalIds?: { ArXiv?: string };
  citationCount?: number | null;
};

type Db = NonNullable<ReturnType<typeof getDb>>;

function isFresh(fetchedAt: Date | null, ttlMs: number): boolean {
  if (!fetchedAt) return false;
  return Date.now() - fetchedAt.getTime() < ttlMs;
}

function toDate(dateStr: string | null | undefined): Date | null {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toDateOnlyString(dateStr: string | null | undefined): string | null {
  const d = toDate(dateStr);
  return d ? d.toISOString().slice(0, 10) : null;
}

// citationsの外部キー制約を満たすための最低限のスタブ行。既に(検索経由などで)行が
// 存在する場合は何も上書きしない(S2にはsummaryがなく、arXiv検索で取れた情報を消さないため)。
async function ensurePaperStub(
  db: Db,
  arxivId: string,
  title: string,
  publicationDate: string | null,
): Promise<void> {
  await db
    .insert(papers)
    .values({
      arxivId,
      title,
      publishedAt: toDate(publicationDate),
    })
    .onConflictDoNothing({ target: papers.arxivId });
}

export async function getCachedCitations(
  arxivId: string,
): Promise<{ references: RelatedPaperRow[]; citations: RelatedPaperRow[] } | null> {
  const db = getDb();
  if (!db) return null;

  const [paper] = await db.select().from(papers).where(eq(papers.arxivId, arxivId)).limit(1);
  if (!paper || !isFresh(paper.s2FetchedAt, CITATIONS_TTL_MS)) return null;

  const rows = await db.select().from(citations).where(eq(citations.citingArxivId, arxivId));

  const toRelated = (r: (typeof rows)[number]): RelatedPaperRow => ({
    title: r.citedTitle,
    publicationDate: r.citedPublicationDate,
    arxivId: r.citedArxivId,
    citationCount: r.citedCitationCount,
  });

  return {
    references: rows.filter((r) => r.direction === "reference").map(toRelated),
    citations: rows.filter((r) => r.direction === "citation").map(toRelated),
  };
}

export async function upsertCitations(
  arxivId: string,
  centerTitle: string,
  centerPublicationDate: string | null,
  references: S2RelatedPaperRaw[],
  citationsList: S2RelatedPaperRaw[],
): Promise<void> {
  const db = getDb();
  if (!db) return;

  await ensurePaperStub(db, arxivId, centerTitle, centerPublicationDate);

  const rowsToInsert = [
    ...references.map((p) => ({ ...p, direction: "reference" as const })),
    ...citationsList.map((p) => ({ ...p, direction: "citation" as const })),
  ]
    // paperIdがない(稀な)ケースはedgeの一意キーが作れないため保存しない
    .filter((p): p is typeof p & { paperId: string } => Boolean(p.paperId))
    .map((p) => ({
      citingArxivId: arxivId,
      direction: p.direction,
      citedPaperId: p.paperId,
      citedArxivId: p.externalIds?.ArXiv ?? null,
      citedTitle: p.title,
      citedPublicationDate: toDateOnlyString(p.publicationDate),
      citedCitationCount: p.citationCount ?? null,
    }));

  await db.delete(citations).where(eq(citations.citingArxivId, arxivId));
  if (rowsToInsert.length > 0) {
    await db.insert(citations).values(rowsToInsert);
  }
  await db.update(papers).set({ s2FetchedAt: new Date() }).where(eq(papers.arxivId, arxivId));
}

export async function getCachedRecommendations(arxivId: string): Promise<RelatedPaperRow[] | null> {
  const db = getDb();
  if (!db) return null;

  const [paper] = await db.select().from(papers).where(eq(papers.arxivId, arxivId)).limit(1);
  if (!paper || !isFresh(paper.recommendationsFetchedAt, RECOMMENDATIONS_TTL_MS)) return null;

  const rows = await db
    .select()
    .from(recommendations)
    .where(eq(recommendations.sourceArxivId, arxivId))
    .orderBy(recommendations.rank);

  return rows.map((r) => ({
    title: r.recommendedTitle,
    publicationDate: r.recommendedPublicationDate,
    arxivId: r.recommendedArxivId,
    citationCount: r.recommendedCitationCount,
  }));
}

export async function upsertRecommendations(arxivId: string, items: S2RelatedPaperRaw[]): Promise<void> {
  const db = getDb();
  if (!db) return;

  // recommendationsのレスポンスには中心論文自身のtitleが含まれないため、スタブ行は作らない。
  // 検索経由でまだ登録されていない論文はキャッシュへの保存だけスキップする(レスポンス自体は返す)。
  const [existing] = await db
    .select({ arxivId: papers.arxivId })
    .from(papers)
    .where(eq(papers.arxivId, arxivId))
    .limit(1);
  if (!existing) return;

  const rowsToInsert = items
    .filter((p): p is typeof p & { paperId: string } => Boolean(p.paperId))
    .map((p, index) => ({
      sourceArxivId: arxivId,
      rank: index,
      recommendedPaperId: p.paperId,
      recommendedArxivId: p.externalIds?.ArXiv ?? null,
      recommendedTitle: p.title,
      recommendedPublicationDate: toDateOnlyString(p.publicationDate),
      recommendedCitationCount: p.citationCount ?? null,
    }));

  await db.delete(recommendations).where(eq(recommendations.sourceArxivId, arxivId));
  if (rowsToInsert.length > 0) {
    await db.insert(recommendations).values(rowsToInsert);
  }
  await db
    .update(papers)
    .set({ recommendationsFetchedAt: new Date() })
    .where(eq(papers.arxivId, arxivId));
}

export type SearchResultForUpsert = {
  arxivId: string;
  title: string;
  summary: string;
  published: string;
  link: string;
  authorNames: string[];
};

// arXiv検索結果をpapers/authors/paper_authorsにupsertする。1件ずつではなく
// バッチ(定数個のクエリ)で行い、検索結果の件数が増えてもラウンドトリップ数を増やさない。
export async function upsertSearchResults(results: SearchResultForUpsert[]): Promise<void> {
  const db = getDb();
  if (!db || results.length === 0) return;

  await db
    .insert(papers)
    .values(
      results.map((r) => ({
        arxivId: r.arxivId,
        title: r.title,
        summary: r.summary,
        publishedAt: toDate(r.published),
        link: r.link,
      })),
    )
    .onConflictDoUpdate({
      target: papers.arxivId,
      set: {
        title: sql`excluded.title`,
        summary: sql`excluded.summary`,
        publishedAt: sql`excluded.published_at`,
        link: sql`excluded.link`,
        metadataFetchedAt: sql`now()`,
      },
    });

  const uniqueNames = Array.from(new Set(results.flatMap((r) => r.authorNames))).filter((n) => n.length > 0);
  if (uniqueNames.length === 0) return;

  await db.insert(authors).values(uniqueNames.map((name) => ({ name }))).onConflictDoNothing({
    target: authors.name,
  });

  const authorRows = await db.select().from(authors).where(inArray(authors.name, uniqueNames));
  const idByName = new Map(authorRows.map((a) => [a.name, a.id]));

  const arxivIds = results.map((r) => r.arxivId);
  await db.delete(paperAuthors).where(inArray(paperAuthors.arxivId, arxivIds));

  const linkRows = results.flatMap((r) =>
    r.authorNames
      .map((name, position) => {
        const authorId = idByName.get(name);
        return authorId ? { arxivId: r.arxivId, authorId, position } : null;
      })
      .filter((row): row is { arxivId: string; authorId: number; position: number } => row !== null),
  );

  if (linkRows.length > 0) {
    await db.insert(paperAuthors).values(linkRows);
  }
}
