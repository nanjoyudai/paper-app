import {
  bigint,
  bigserial,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

// arXiv論文のメタデータキャッシュ。arxivIdをそのままキーにする（バージョン番号は含めない）。
// metadataFetchedAt: title/summary/publishedAt/link を最後に取得・更新した時刻（arXiv由来）。
// s2FetchedAt: references/citationsをS2から最後に取得した時刻（citationsテーブルの鮮度判定に使う）。
// recommendationsFetchedAt: 類似論文をS2から最後に取得した時刻。
export const papers = pgTable("papers", {
  arxivId: text("arxiv_id").primaryKey(),
  title: text("title").notNull(),
  // S2経由(citations/recommendations)で先に作られる行はabstractを持たないため、
  // arXiv検索で取得できるまではnull。
  summary: text("summary"),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  link: text("link"),
  s2PaperId: text("s2_paper_id"),
  citationCount: integer("citation_count"),
  metadataFetchedAt: timestamp("metadata_fetched_at", { withTimezone: true }).notNull().defaultNow(),
  s2FetchedAt: timestamp("s2_fetched_at", { withTimezone: true }),
  recommendationsFetchedAt: timestamp("recommendations_fetched_at", { withTimezone: true }),
});

export const authors = pgTable("authors", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  name: text("name").notNull().unique(),
});

// 論文と著者の多対多。positionで著者順を保持する。
export const paperAuthors = pgTable(
  "paper_authors",
  {
    arxivId: text("arxiv_id")
      .notNull()
      .references(() => papers.arxivId, { onDelete: "cascade" }),
    authorId: bigint("author_id", { mode: "number" })
      .notNull()
      .references(() => authors.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
  },
  (table) => [primaryKey({ columns: [table.arxivId, table.authorId] })],
);

// 引用の有向エッジ。direction='reference'はcitingArxivIdが引用している側（先行研究）、
// direction='citation'はcitingArxivIdを引用している側（後続研究）。
// citedPaperIdはSemantic ScholarのpaperId（fieldsで指定しなくても常に返る値）で、
// 相手側にarXiv IDがない場合でも一意な識別子として使える。
export const citations = pgTable(
  "citations",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    citingArxivId: text("citing_arxiv_id")
      .notNull()
      .references(() => papers.arxivId, { onDelete: "cascade" }),
    direction: text("direction", { enum: ["reference", "citation"] }).notNull(),
    citedPaperId: text("cited_paper_id").notNull(),
    citedArxivId: text("cited_arxiv_id"),
    citedTitle: text("cited_title").notNull(),
    citedPublicationDate: date("cited_publication_date"),
    citedCitationCount: integer("cited_citation_count"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("citations_edge_key").on(table.citingArxivId, table.direction, table.citedPaperId),
    index("citations_citing_direction_idx").on(table.citingArxivId, table.direction),
  ],
);

// Semantic Scholar Recommendations APIの結果。rankで元の類似度順を保持する。
export const recommendations = pgTable(
  "recommendations",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    sourceArxivId: text("source_arxiv_id")
      .notNull()
      .references(() => papers.arxivId, { onDelete: "cascade" }),
    rank: integer("rank").notNull(),
    recommendedPaperId: text("recommended_paper_id").notNull(),
    recommendedArxivId: text("recommended_arxiv_id"),
    recommendedTitle: text("recommended_title").notNull(),
    recommendedPublicationDate: date("recommended_publication_date"),
    recommendedCitationCount: integer("recommended_citation_count"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("recommendations_edge_key").on(table.sourceArxivId, table.recommendedPaperId),
    index("recommendations_source_idx").on(table.sourceArxivId),
  ],
);
