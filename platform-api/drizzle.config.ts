import { defineConfig } from "drizzle-kit";

const { PGHOST, POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD } = process.env;

export default defineConfig({
  dialect: "postgresql",
  schema: [
    "./db/schema/*.ts",                // 共通基盤APIのテーブル定義
    "../task-board-api/db/schema/*.ts", // ボードAPIのテーブル定義
  ],
  out: "./drizzle",

  // 接続情報がそろったときに、migrateで使う接続先を設定する。
  dbCredentials:
    PGHOST && POSTGRES_DB && POSTGRES_USER && POSTGRES_PASSWORD
      ? {
          host: PGHOST,
          database: POSTGRES_DB,
          user: POSTGRES_USER,
          password: POSTGRES_PASSWORD,
          // ローカルのPostgreSQLはTLSなしで接続する。
          ssl: false,
        }
      : undefined,
});