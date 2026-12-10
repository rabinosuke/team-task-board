import { closeDb, getDb } from "@team-task-board/db-client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// プールの作成・再利用だけを確認するので、実際のDBには接続しない。
beforeEach(() => {
  vi.stubEnv("PGHOST", "localhost");
  vi.stubEnv("PGDATABASE", "pool_test");
  vi.stubEnv("PGUSER", "pool_test");
  vi.stubEnv("PGPASSWORD", "unused");
});

afterEach(async () => {
  await closeDb();
  vi.unstubAllEnvs();
});

test("初めてDBを使うときに接続設定を確認し、設定後にやり直せる", () => {
  vi.stubEnv("PGHOST", "");
  expect(() => getDb()).toThrow("PGHOST");
  vi.stubEnv("PGHOST", "localhost");
  expect(getDb().$client.totalCount).toBe(0);
});

test("同じプロセスでは最大5接続の同じプールを再利用する", () => {
  const db = getDb();
  expect(getDb()).toBe(db);
  expect(db.$client.options.max).toBe(5);
});

test("何度閉じてもよく、次に使うと新しいプールになる", async () => {
  await closeDb();
  const first = getDb();
  const closing = closeDb();
  const next = getDb();
  await closing;
  expect(next.$client).not.toBe(first.$client);
  expect(getDb()).toBe(next);
  await expect(first.$client.connect()).rejects.toThrow(/end/i);
  await closeDb();
  await closeDb();
});
