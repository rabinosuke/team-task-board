import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

// 呼び出したAPIの接続設定でプールを作り、Drizzleを返す。
function createDb() {
  // ComposeがこのAPIに渡した、接続先・DB名・ユーザー名・パスワードを読む。
  const { PGHOST, PGDATABASE, PGUSER, PGPASSWORD } = process.env;

  if (!PGHOST || !PGDATABASE || !PGUSER || !PGPASSWORD) {
    throw new Error("PGHOST, PGDATABASE, PGUSER and PGPASSWORD are required.");
  }

  // pgは上のPG環境変数を使う。最大5接続、接続待ちは最大5秒。
  const pool = new Pool({
    max: 5,
    connectionTimeoutMillis: 5_000,
  });

  // 使用していない接続でエラーが起きたときも、APIのログに記録する。
  pool.on("error", (error) => {
    console.error("Idle PostgreSQL connection error:", error.message);
  });

  // このプールを使って検索・登録できるようにする。
  return drizzle({ client: pool });
}

// 各APIプロセスのメモリに保存し、開発時にモジュールが再読み込みされても再利用する。
const dbRuntime = globalThis as typeof globalThis & {
  teamTaskBoardDb?: ReturnType<typeof createDb>;
};

export function getDb() {
  if (dbRuntime.teamTaskBoardDb === undefined) {
    dbRuntime.teamTaskBoardDb = createDb();
  }
  return dbRuntime.teamTaskBoardDb;
}

// テストなどで利用を終えたときに閉じる。通常のリクエストでは呼ばない。
export async function closeDb(): Promise<void> {
  const db = dbRuntime.teamTaskBoardDb;
  // 先に保存値を外し、終了処理中のプールを次の getDb() に渡さない。
  delete dbRuntime.teamTaskBoardDb;
  await db?.$client.end();
}
