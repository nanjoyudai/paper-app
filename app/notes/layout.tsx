import type { Metadata } from "next";

// page.tsxはClient Componentでmetadataをexportできないため、レイアウト側で指定する。
export const metadata: Metadata = {
  title: "読書ノート | paper-app",
  description: "arXiv論文の読書ノートを定型の観点で記録し、ノート同士の引用関係をグラフで確認できます。",
};

export default function NotesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
