import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { companies, employees, operators } from "@/db/schema/accounts";
import { teamMemberships, teams } from "../../../task-board-api/db/schema/teams";
import { closeDb, getDb } from "@team-task-board/db-client";

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("所属チーム一覧", () => {
  // 各テストで使うため、getDb() が返すDrizzleを入れる変数を用意する。
  let db: ReturnType<typeof getDb>;

  // このファイルのテストを始める前に、一度だけ実行する。
  beforeAll(() => {
    // 接続先がテスト専用DBであることを確認する。
    if (
      process.env.PGHOST !== "test-db" ||
      process.env.PGDATABASE !== "task_board_test" ||
      process.env.PGUSER !== "test_app"
    ) {
      throw new Error("結合テストには test-db の task_board_test を test_app で指定してください。");
    }

    // チェックを通ったら、テストで使うDrizzleを取得する。
    db = getDb();
  });

  afterAll(closeDb);

  test("本人が現在所属しているチームだけを役割つきで返す", async () => {
    const { findTeamForEmployee, listTeamsForEmployee } =  await import("./list-teams-for-employee");
    const operatorId = randomUUID();
    const companyId = randomUUID();
    const employeeId = randomUUID();
    const otherEmployeeId = randomUUID();
    const activeTeamId = randomUUID();
    const formerTeamId = randomUUID();
    const otherTeamId = randomUUID();
    const activeTeamName = "現在所属しているチーム";

    // このテストで使う社員、チーム、所属をまとめて登録する。
    await db.transaction(async (transaction) => {
      await transaction.insert(operators).values({
        id: operatorId,
        email: `operator-${operatorId}@example.com`,
        passwordHash: "unused-in-this-test",
      });
      await transaction.insert(companies).values({
        id: companyId,
        companyCode: companyId,
        name: "結合テスト用の会社",
        createdByOperatorId: operatorId,
      });
      await transaction.insert(employees).values([
        {
          id: employeeId,
          companyId,
          employeeCode: "employee",
          fullName: "対象の社員",
          email: `employee-${employeeId}@example.com`,
        },
        {
          id: otherEmployeeId,
          companyId,
          employeeCode: "other-employee",
          fullName: "別の社員",
          email: `employee-${otherEmployeeId}@example.com`,
        },
      ]);
      await transaction.insert(teams).values([
        { id: activeTeamId, companyId, name: activeTeamName },
        { id: formerTeamId, companyId, name: "脱退したチーム" },
        { id: otherTeamId, companyId, name: "別の社員が所属するチーム" },
      ]);
      await transaction.insert(teamMemberships).values([
        { teamId: activeTeamId, employeeId, companyId, role: "leader" },
        {
          teamId: formerTeamId,
          employeeId,
          companyId,
          role: "member",
          joinedAt: new Date("2025-01-01T00:00:00Z"),
          leftAt: new Date("2025-01-02T00:00:00Z"),
        },
        { teamId: otherTeamId, employeeId: otherEmployeeId, companyId, role: "member" },
      ]);
    });

    try {
      expect(await listTeamsForEmployee(employeeId)).toEqual([
        { teamId: activeTeamId, name: activeTeamName, role: "leader" },
      ]);
      expect(await findTeamForEmployee(employeeId, activeTeamId)).toEqual({
        teamId: activeTeamId,
        name: activeTeamName,
        role: "leader",
      });

      expect(await findTeamForEmployee(employeeId, formerTeamId)).toBeNull();
      expect(await findTeamForEmployee(employeeId, otherTeamId)).toBeNull();
    } finally {
      // このテストで作った行を、参照されている側より先に所属から消す。
      await db.transaction(async (transaction) => {
        await transaction.delete(teamMemberships).where(eq(teamMemberships.companyId, companyId));
        await transaction.delete(teams).where(eq(teams.companyId, companyId));
        await transaction.delete(employees).where(eq(employees.companyId, companyId));
        await transaction.delete(companies).where(eq(companies.id, companyId));
        await transaction.delete(operators).where(eq(operators.id, operatorId));
      });
    }
  });
});
