import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { teams, teamMemberships } from "../db/schema/teams";
import { dbTest } from "../test/board-db-test";
import { findTeamForEmployee, listTeamsForEmployee } from "./list-teams-for-employee";

dbTest("本人が現在所属しているチームだけを返す", async ({ setupDb, board }) => {
  expect.hasAssertions();

  // 共通の登録処理で社員Aは開発チームに所属済み。このテストだけで使う経理チームを追加する。
  const { companyId, employeeA, employeeB, developmentTeam, salesTeam } = board;
  const accountingTeam = { id: randomUUID(), companyId, name: "経理チーム" };
  await setupDb.transaction(async (tx) => {
    await tx.insert(teams).values(accountingTeam);
    await tx.insert(teamMemberships).values([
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
});
