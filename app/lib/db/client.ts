import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

type Database = ReturnType<typeof drizzle<typeof schema>>;

let cached: Database | null | undefined;

// DATABASE_URL未設定でも検索・引用関係・類似論文が動き続けられるよう、接続は遅延生成かつ
// null許容にする。呼び出し側はnullの場合DBキャッシュをスキップし、これまで通り外部APIを直接叩く。
export function getDb(): Database | null {
  if (cached !== undefined) return cached;

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    cached = null;
    return cached;
  }

  const sql = neon(databaseUrl);
  cached = drizzle(sql, { schema });
  return cached;
}
