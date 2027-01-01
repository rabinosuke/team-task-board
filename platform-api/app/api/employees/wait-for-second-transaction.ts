import { sql } from "drizzle-orm";
import { expect, vi } from "vitest";
import type { getDb } from "@team-task-board/db-client";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export async function waitForSecondTransaction(tx: Transaction) {
  await vi.waitFor(async () => {
    const { rows } = await tx.execute<{ waiting: boolean }>(sql`
      select exists (select 1 from pg_locks where not granted and locktype = 'transactionid'
        and pg_backend_pid() = any(pg_blocking_pids(pid))) as waiting`);
    expect(rows[0].waiting).toBe(true);
  }, { timeout: 2500, interval: 15 });
}
