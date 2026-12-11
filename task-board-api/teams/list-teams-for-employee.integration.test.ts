// test でテストを1件定義し、expect で実際の結果と期待した結果を比べる。
import { expect, test } from "vitest";
// テストを実行するたびに、会社・社員・チーム用の新しいIDを作る。
import { randomUUID } from "node:crypto";

// 今回テストする、社員の所属チーム一覧をDBから取得する関数。
import { listTeamsForEmployee } from "./list-teams-for-employee";
// RUN_DB_TESTS が "1" のときだけ、この関数で定義したテストを実行する。
const dbTest = test.skipIf(process.env.RUN_DB_TESTS !== "1");

dbTest("本人が現在所属しているチームだけを返す", async () => {
  // 検索結果のチェックを1回も実行しなかったら、このテストを失敗にする。
  expect.hasAssertions();
  // 開発用DBにテストデータを書き込まないよう、接続先を確認する。
  if (
    process.env.PGHOST !== "test-db" ||
    process.env.PGDATABASE !== "task_board_test"
  ) {
    throw new Error("所属テストの接続先には test-db の task_board_test を指定してください。");
  }

  // 社員2人とチーム3つは、すべて同じ会社に所属する。
  const companyId = randomUUID();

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
});
