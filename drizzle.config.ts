import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./app/lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    // マイグレーション(DDL)はNeonの推奨に従い、pooler経由ではなく直接接続を使う。
    // アプリのランタイムクエリ(app/lib/db/client.ts)は引き続きpooled/HTTPドライバを使う。
    url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? "",
  },
});
