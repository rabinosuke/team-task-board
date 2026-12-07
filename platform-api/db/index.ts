import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

function createPool(): Pool {
  const { PGHOST, PGDATABASE, PGUSER, PGPASSWORD } = process.env;

  if (!PGHOST || !PGDATABASE || !PGUSER || !PGPASSWORD) {
    throw new Error("PGHOST, PGDATABASE, PGUSER and PGPASSWORD are required.");
  }

  // pgはComposeが設定したPG環境変数を接続に使う。
  const pool = new Pool({
    max: 5,
    connectionTimeoutMillis: 5_000,
  });

  pool.on("error", (error) => {
    console.error("Idle PostgreSQL connection error:", error.message);
  });

  return pool;
}

const dbRuntime = globalThis as typeof globalThis & {
  taskBoardDbPool?: Pool;
};

const pool = dbRuntime.taskBoardDbPool ?? createPool();

// 開発中にコードを再読み込みしても、同じプロセスの接続を再利用する。
if (process.env.NODE_ENV !== "production") {
  dbRuntime.taskBoardDbPool = pool;
}

export const db = drizzle({ client: pool });
