// test でテストを1件定義し、expect で実際の結果と期待した結果を比べる。
import { expect, test } from "vitest";
// テストを実行するたびに、会社・社員・チーム用の新しいIDを作る。
import { randomUUID } from "node:crypto";
// テストデータ用の接続は、ボードAPIの読み取り用接続から分ける。
import { openTestSetupDb } from "@team-task-board/db-client/testing";
import { operators, companies, employees } from "../../platform-api/db/schema/accounts";

// テスト用のチームと「どの社員がどのチームに所属するか」を登録するテーブル。
import { teams, teamMemberships } from "../db/schema/teams";

// 今回テストするチーム検索用の関数を読み込む。
import {
  listTeamsForEmployee, // 社員が現在所属しているチーム一覧を取得する。
  findTeamForEmployee,  // 指定したチームに社員が現在所属しているか確認する。
} from "./list-teams-for-employee";
// 削除対象を指定するための条件を作る関数。
import { eq } from "drizzle-orm";

// チーム検索で使用したDB接続プールを終了する共通関数。
import { closeDb } from "@team-task-board/db-client";

// RUN_DB_TESTS が "1" のときだけ、この関数で定義したテストを実行する。
const dbTest = test.skipIf(process.env.RUN_DB_TESTS !== "1");

dbTest("本人が現在所属しているチームだけを返す", async () => {
  // 検索結果のチェックを1回も実行しなかったら、このテストを失敗にする。
  expect.hasAssertions();

  // 社員2人とチーム3つは、すべて同じ会社に所属する。
  const companyId = randomUUID();
  // この会社を登録した運営者を1人用意する。
  const operatorId = randomUUID();
  const operator = {
    id: operatorId,
    email: `operator-${operatorId}@example.com`,
    passwordHash: "unused-in-this-test", // 所属テストではログインしないので仮の値を使う。
  };

  // 社員A・社員Bと同じ companyId を使い、会社を1社用意する。
  const company = {
    id: companyId,
    companyCode: companyId,
    name: "所属テスト用の会社",
    createdByOperatorId: operator.id,
  };

  // 社員Aが今回の検索対象。社員Bは他人のチームが混ざらないか確かめるために使う。
  const employeeA = {
    id: randomUUID(),
    companyId,
    employeeCode: "A001",
    fullName: "テスト社員A",
    email: "employee-a@example.com",
  };
  const employeeB = {
    id: randomUUID(),
    companyId,
    employeeCode: "B001",
    fullName: "テスト社員B",
    email: "employee-b@example.com",
  };

  // あとで社員とチームを結び付けるため、チームごとにIDを用意する。
  const developmentTeam = { id: randomUUID(), companyId, name: "開発チーム" };
  const salesTeam = { id: randomUUID(), companyId, name: "営業チーム" };
  const accountingTeam = { id: randomUUID(), companyId, name: "経理チーム" };

  // 接続先と検索用ユーザーを確認し、登録・削除用の接続を開く。
  const setupDb = await openTestSetupDb("task_board_api");
  try {
    // 運営者と会社の登録をまとめる。途中で失敗したら両方とも取り消す。
    await setupDb.transaction(async (tx) => {
      // 先に、会社を登録した運営者を1人保存する。
      await tx.insert(operators).values(operator);

      // 次に、その運営者のIDを持つ会社を1社保存する。
      await tx.insert(companies).values(company);
      // 社員マスタに社員Aと社員Bをまとめて登録する。
      await tx.insert(employees).values([
        employeeA,
        employeeB,
      ]);

      // チームテーブルに3つのチームをまとめて登録する。
      await tx.insert(teams).values([
        developmentTeam,
        salesTeam,
        accountingTeam,
      ]);
      // 社員とチームの所属関係を3件登録する。
      await tx.insert(teamMemberships).values([
        {
          // 社員Aは開発チームのリーダーとして所属中。
          companyId,
          teamId: developmentTeam.id,
          employeeId: employeeA.id,
          role: "leader",
        },
        {
          // 社員Aは営業チームをすでに脱退している。
          companyId,
          teamId: salesTeam.id,
          employeeId: employeeA.id,
          role: "member",
          joinedAt: new Date("2025-01-01T00:00:00Z"),
          leftAt: new Date("2025-02-01T00:00:00Z"),
        },
        {
          // 経理チームには社員Bだけが所属している。
          companyId,
          teamId: accountingTeam.id,
          employeeId: employeeB.id,
          role: "member",
        },
      ]);
    });
    try {
      // 社員Aの所属チームを検索する。
      const result = await listTeamsForEmployee({
        companyId,
        employeeId: employeeA.id,
      });

      // 検索結果が開発チーム1件だけであることを確認する。
      expect(result).toEqual([
        {
          teamId: developmentTeam.id,
          name: "開発チーム",
          role: "leader",
        },
      ]);
      // 社員AのIDはそのままで、会社IDだけ別の値に変更して検索する。
      const otherCompanyTeams = await listTeamsForEmployee({
        companyId: randomUUID(),
        employeeId: employeeA.id,
      });

      // 会社IDが一致しないため、検索結果が0件になることを確認する。
      expect(otherCompanyTeams).toEqual([]);

      // 社員Aが開発チームに所属しているか検索する。
      const foundTeam = await findTeamForEmployee(
        {
          companyId,                // 会社ID
          employeeId: employeeA.id, // 社員ID
        },
        developmentTeam.id,         // 検索対象のチームID
      );

      // 開発チームの情報と社員Aの役割が正しく取得できることを確認する。
      expect(foundTeam).toEqual({
        teamId: developmentTeam.id,
        name: "開発チーム",
        role: "leader",
      });

      // 社員Aがすでに脱退している営業チームを検索する。
      const formerTeam = await findTeamForEmployee(
        {
          companyId,
          employeeId: employeeA.id,
        },
        salesTeam.id,
      );

      // 脱退済みなので、チーム情報が取得できないことを確認する。
      expect(formerTeam).toBeNull();

      // 社員Bだけが所属している経理チームを、社員AのIDで検索する。
      const unrelatedTeam = await findTeamForEmployee(
        {
          companyId,
          employeeId: employeeA.id,
        },
        accountingTeam.id,
      );

      // 社員Aは所属していないため、取得できないことを確認する。
      expect(unrelatedTeam).toBeNull();

      // DBに登録していない新しいチームIDを作成する。
      const missingTeamId = randomUUID();

      // 存在しないチームIDを指定して検索する。
      const missingTeam = await findTeamForEmployee(
        {
          companyId,
          employeeId: employeeA.id,
        },
        missingTeamId,
      );

      // 該当するチームが存在しないため、nullになることを確認する。
      expect(missingTeam).toBeNull();

      // 社員IDとチームIDは正しいまま、会社IDだけ変更して検索する。
      const wrongCompanyTeam = await findTeamForEmployee(
        {
          companyId: randomUUID(),
          employeeId: employeeA.id,
        },
        developmentTeam.id,
      );

      // 会社IDが一致しないため、チーム情報を取得できないことを確認する。
      expect(wrongCompanyTeam).toBeNull();

    } finally {
      // テストの成功・失敗にかかわらず、テストデータを削除する。
      await setupDb.transaction(async (tx) => {
        // 所属情報を削除する。
        await tx.delete(teamMemberships)
          .where(eq(teamMemberships.companyId, companyId));

        // チームを削除する。
        await tx.delete(teams)
          .where(eq(teams.companyId, companyId));

        // 社員を削除する。
        await tx.delete(employees)
          .where(eq(employees.companyId, companyId));

        // 会社を削除する。
        await tx.delete(companies)
          .where(eq(companies.id, companyId));

        // 運営者を削除する。
        await tx.delete(operators)
          .where(eq(operators.id, operatorId));
      });
    }
  } finally {
    // テストデータ登録用の接続と検索用の接続プールを閉じる。
    await Promise.all([setupDb.$client.end(), closeDb()]);
  }
});