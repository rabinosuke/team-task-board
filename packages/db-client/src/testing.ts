import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";
import { sql } from "drizzle-orm";
import type { getDb } from "./index";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

// 先行の確定・取消の前に、別接続がこのトランザクションを実際に待っていることを確認する。
export async function waitForSecondTransaction(tx: Transaction) {
  const deadline = Date.now() + 2500;
  do {
    const { rows } = await tx.execute<{ waiting: boolean }>(sql`
      select exists (select 1 from pg_locks where not granted and locktype = 'transactionid'
        and pg_backend_pid() = any(pg_blocking_pids(pid))) as waiting`);
    if (rows[0].waiting) return;
    await new Promise(resolve => setTimeout(resolve, 15));
  } while (Date.now() < deadline);
  throw new Error("後続トランザクションのロック待ちを確認できませんでした。");
}

// 結合テストの準備・後片付け専用。検索対象の関数は通常どおり getDb() を使う。
export async function openTestSetupDb(apiUser: "test_app" | "task_board_api") {
  const { RUN_DB_TESTS, PGHOST, PGDATABASE, PGUSER, TEST_SETUP_PASSWORD } = process.env;
  if (
    RUN_DB_TESTS !== "1" ||
    PGHOST !== "test-db" ||
    PGDATABASE !== "task_board_test" ||
    PGUSER !== apiUser
  ) {
    throw new Error(`結合テストには test-db の task_board_test を ${apiUser} で指定してください。`);
  }
  if (!TEST_SETUP_PASSWORD) {
    throw new Error("テスト実行時に TEST_SETUP_PASSWORD を指定してください。");
  }

  const client = new Client({
    host: PGHOST,
    database: PGDATABASE,
    user: "test_setup",
    password: TEST_SETUP_PASSWORD,
  });
  await client.connect();
  return drizzle({ client });
}
