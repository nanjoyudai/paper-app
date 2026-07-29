CREATE TABLE "authors" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "authors_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "citations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"citing_arxiv_id" text NOT NULL,
	"direction" text NOT NULL,
	"cited_paper_id" text NOT NULL,
	"cited_arxiv_id" text,
	"cited_title" text NOT NULL,
	"cited_publication_date" date,
	"cited_citation_count" integer,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "citations_edge_key" UNIQUE("citing_arxiv_id","direction","cited_paper_id")
);
--> statement-breakpoint
CREATE TABLE "paper_authors" (
	"arxiv_id" text NOT NULL,
	"author_id" bigint NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "paper_authors_arxiv_id_author_id_pk" PRIMARY KEY("arxiv_id","author_id")
);
--> statement-breakpoint
CREATE TABLE "papers" (
	"arxiv_id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"published_at" timestamp with time zone,
	"link" text,
	"s2_paper_id" text,
	"citation_count" integer,
	"metadata_fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"s2_fetched_at" timestamp with time zone,
	"recommendations_fetched_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "recommendations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"source_arxiv_id" text NOT NULL,
	"rank" integer NOT NULL,
	"recommended_paper_id" text NOT NULL,
	"recommended_arxiv_id" text,
	"recommended_title" text NOT NULL,
	"recommended_publication_date" date,
	"recommended_citation_count" integer,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recommendations_edge_key" UNIQUE("source_arxiv_id","recommended_paper_id")
);
--> statement-breakpoint
ALTER TABLE "citations" ADD CONSTRAINT "citations_citing_arxiv_id_papers_arxiv_id_fk" FOREIGN KEY ("citing_arxiv_id") REFERENCES "public"."papers"("arxiv_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_authors" ADD CONSTRAINT "paper_authors_arxiv_id_papers_arxiv_id_fk" FOREIGN KEY ("arxiv_id") REFERENCES "public"."papers"("arxiv_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_authors" ADD CONSTRAINT "paper_authors_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendations" ADD CONSTRAINT "recommendations_source_arxiv_id_papers_arxiv_id_fk" FOREIGN KEY ("source_arxiv_id") REFERENCES "public"."papers"("arxiv_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "citations_citing_direction_idx" ON "citations" USING btree ("citing_arxiv_id","direction");--> statement-breakpoint
CREATE INDEX "recommendations_source_idx" ON "recommendations" USING btree ("source_arxiv_id");