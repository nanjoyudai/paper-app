import { XMLParser } from "fast-xml-parser";

// arXiv APIのAtomフィードのパース。/api/search（キーワード検索）と/api/paper（ID指定の取得）で共有する。

export type Paper = {
  id: string;
  title: string;
  summary: string;
  authors: string[];
  published: string;
  link: string;
};

type ArxivEntry = {
  id: string;
  title: string;
  summary: string;
  published: string;
  author?: { name: string } | { name: string }[];
  link?: { "@_href": string; "@_rel": string }[] | { "@_href": string; "@_rel": string };
};

function toArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function parseEntry(entry: ArxivEntry): Paper {
  const links = toArray(entry.link);
  const abstractLink = links.find((l) => l["@_rel"] === "alternate")?.["@_href"] ?? entry.id;

  return {
    id: entry.id,
    title: entry.title.trim().replace(/\s+/g, " "),
    summary: entry.summary.trim().replace(/\s+/g, " "),
    authors: toArray(entry.author).map((a) => a.name),
    published: entry.published,
    link: abstractLink,
  };
}

export function parseArxivFeed(xml: string): { papers: Paper[]; totalResults: number } {
  const parser = new XMLParser();
  const parsed = parser.parse(xml);
  const entries: ArxivEntry[] = toArray(parsed?.feed?.entry);
  return {
    papers: entries.map(parseEntry),
    totalResults: Number(parsed?.feed?.["opensearch:totalResults"]) || 0,
  };
}
