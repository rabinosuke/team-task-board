import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { closeDb, getDb } from "@team-task-board/db-client";
import { openTestSetupDb } from "@team-task-board/db-client/testing";
import { hashPassword } from "@/lib/auth/password";
import { authenticateEmployee } from "@/platform/auth/authenticate-employee";
import { createEmployeeSession } from "@/platform/auth/create-employee-session";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";
import { companies, employees, operators } from "./schema/accounts";
import { employeeSessions } from "./schema/sessions";

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("API用DBユーザーの権限", () => {
  let setupDb: Awaited<ReturnType<typeof openTestSetupDb>>;

  beforeAll(async () => {
    setupDb = await openTestSetupDb("test_app");
  });

  afterAll(async () => {
    await Promise.all([setupDb?.$client.end(), closeDb()]);
  });

  test("両APIの読み書きは許可した表と操作に限られる", async () => {
    // PostgreSQLに問い合わせ、ロールから引き継いだ権限も確認する。
    const result = await getDb().$client.query(`
      SELECT u.name, t.relname, action
      FROM pg_class t
      CROSS JOIN (VALUES ('test_app'), ('task_board_api')) AS u(name)
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS action
      WHERE t.relnamespace = 'public'::regnamespace AND t.relkind = 'r'
        AND has_table_privilege(u.name, t.oid, action)
    `);
    const actual = result.rows.map(({ name, relname, action }) => [name, relname, action]);
    expect(actual.sort()).toEqual([
      ["test_app", "companies", "SELECT"],
      ["test_app", "employees", "SELECT"],
      ["test_app", "employee_sessions", "SELECT"],
      ["test_app", "employee_sessions", "INSERT"],
      ["test_app", "teams", "SELECT"],
      ["test_app", "team_memberships", "SELECT"],
      ["task_board_api", "teams", "SELECT"],
      ["task_board_api", "team_memberships", "SELECT"],
      ["task_board_api", "tickets", "SELECT"],
    ].sort());
  });

  test("ボードAPIは社員マスタのID・会社ID・氏名だけを読み取れる", async () => {
    // 表単位の検査では列ごとの許可が分からないため、全列の実効権限も確認する。
    // 他の列の読み取りや、どの列への書き込みが追加されても検出する。
    const result = await getDb().$client.query(`
      SELECT a.attname, action
      FROM pg_attribute a
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) AS action
      WHERE a.attrelid = 'public.employees'::regclass
        AND a.attnum > 0 AND NOT a.attisdropped
        AND has_column_privilege('task_board_api', a.attrelid, a.attnum, action)
      ORDER BY a.attname, action
    `);
    expect(result.rows).toEqual([
      { attname: "company_id", action: "SELECT" },
      { attname: "full_name", action: "SELECT" },
      { attname: "id", action: "SELECT" },
    ]);
  });

  test("共通基盤の権限で社員ログイン・セッション作成・照合ができる", async () => {
    const operatorId = randomUUID();
    const companyId = randomUUID();
    const employeeId = randomUUID();
    const password = randomUUID();
    const passwordHash = await hashPassword(password);

    await setupDb.transaction(async (tx) => {
      await tx.insert(operators).values({
        id: operatorId, email: `${operatorId}@example.com`, passwordHash: "unused",
      });
      await tx.insert(companies).values({
        id: companyId, companyCode: companyId, name: "権限テスト", createdByOperatorId: operatorId,
      });
      await tx.insert(employees).values({
        id: employeeId, companyId, employeeCode: "A", fullName: "テスト社員",
        email: `${employeeId}@example.com`, passwordHash, activatedAt: new Date(),
      });
    });

    try {
      expect(await authenticateEmployee(companyId, "A", password)).toBe(employeeId);
      const { token } = await createEmployeeSession(employeeId);
      expect(await findActiveEmployeeSession(token)).toEqual({
        employeeId, companyId, isCompanyAdmin: false,
      });
    } finally {
      await setupDb.transaction(async (tx) => {
        await tx.delete(employeeSessions).where(eq(employeeSessions.employeeId, employeeId));
        await tx.delete(employees).where(eq(employees.id, employeeId));
        await tx.delete(companies).where(eq(companies.id, companyId));
        await tx.delete(operators).where(eq(operators.id, operatorId));
      });
    }
  });
});
