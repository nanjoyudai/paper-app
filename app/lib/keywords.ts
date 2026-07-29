// LLM API不要の軽量なキーワード抽出。abstract内の単語頻度からstopwordと
// 論文abstractによく出る定型語を除いて上位N件を返すだけの単純なヒューリスティック。
// 各abstractは短く独立しているため、コーパス全体を必要とするTF-IDFではなく
// 単純な出現頻度（TF）で十分と判断した。
const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "then", "else", "for", "to", "of", "in", "on", "at",
  "by", "with", "from", "up", "down", "out", "off", "over", "under", "again", "further", "once",
  "here", "there", "when", "where", "why", "how", "all", "any", "both", "each", "few", "more",
  "most", "other", "some", "such", "no", "nor", "not", "only", "own", "same", "so", "than", "too",
  "very", "can", "will", "just", "should", "now", "is", "are", "was", "were", "be", "been", "being",
  "have", "has", "had", "having", "do", "does", "did", "doing", "would", "could", "might", "must",
  "shall", "this", "that", "these", "those", "which", "who", "whom", "what", "into", "about",
  "between", "during", "before", "after", "above", "below", "our", "their", "its", "his", "her",
  "also", "we", "you", "they", "them", "paper", "propose", "proposed", "approach", "approaches",
  "method", "methods", "using", "use", "used", "based", "results", "result", "show", "shows",
  "shown", "achieve", "achieves", "achieved", "novel", "new", "work", "study", "present", "presents",
  "provide", "provides", "provided", "demonstrate", "demonstrates", "demonstrated", "existing",
  "recent", "recently", "significantly", "compared", "comparison", "various", "several", "however",
]);

export function extractKeywords(text: string, count = 5): string[] {
  const counts = new Map<string, number>();

  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));

  for (const w of words) {
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([word]) => word);
}
