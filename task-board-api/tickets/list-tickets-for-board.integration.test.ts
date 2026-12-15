// テスト用の会社・社員・チーム・チケットのIDを生成する。
import { randomUUID } from "node:crypto";

// testでテストを定義し、expectで検索結果と期待値を比較する。
import { expect, test } from "vitest";

// テストデータの登録・削除に使用する。
import {
  eq,      // 指定した値と一致する条件を作る。
  inArray, // 複数のIDを指定してまとめて削除する。
  sql,     // 完了から14日前などの日時をSQLで指定する。
} from "drizzle-orm";

// テスト終了後に検索用のDB接続プールを閉じる。
import { closeDb } from "@team-task-board/db-client";

// テストデータの登録・削除専用のDB接続を取得する。
import { openTestSetupDb } from "@team-task-board/db-client/testing";

// テスト用の運営者・会社・社員を登録するためのテーブル定義。
import {
  operators,
  companies,
  employees,
} from "../../platform-api/db/schema/accounts";

// テスト用のチームと所属情報を登録するためのテーブル定義。
import { teams, teamMemberships } from "../db/schema/teams";

// テスト用のチケットを登録するためのテーブル定義。
import { tickets } from "../db/schema/tickets";

// 今回テストするチケット検索関数。
import { listTicketsForBoard } from "./list-tickets-for-board";

// 環境変数 RUN_DB_TESTS が "1" のときだけDBテストを実行する。
// それ以外の場合はテストをスキップする。
const dbTest = test.skipIf(process.env.RUN_DB_TESTS !== "1");

// ボードに表示するチケットの検索処理をテストする。
dbTest("所属チームの表示対象チケットだけを取得する", async () => {
  // 結果の確認が一度も行われなかった場合はテストを失敗にする。
  expect.hasAssertions();

  // ========================================
  // ① 運営者のデータを用意する
  // ========================================

  // 運営者のIDをランダムに生成する。
  const operatorId = randomUUID();

  const operator = {
    id: operatorId,

    // メールアドレスの重複を防ぐため、生成したIDを使用する。
    email: `operator-${operatorId}@example.com`,

    // 今回はログイン処理を行わないため、仮の値を設定する。
    passwordHash: "unused-in-this-test",
  };

  // ========================================
  // ② 会社のデータを用意する
  // ========================================

  // 社員とチームで共通して使用する会社IDを生成する。
  const companyId = randomUUID();

  const company = {
    id: companyId,

    // テストのため会社コードにも同じUUIDを使用する。
    companyCode: companyId,

    name: "チケット検索テスト用の会社",

    // この会社を登録した運営者のID。
    createdByOperatorId: operator.id,
  };

  // ========================================
  // ③ 社員のデータを用意する
  // ========================================

  // 開発チームと営業チームの両方に所属させる社員。
  const employeeA = {
    id: randomUUID(),
    companyId,
    employeeCode: "A001",
    fullName: "テスト社員A",
    email: "employee-a@example.com",
  };

  // 開発チームだけに所属させる社員。
  const employeeB = {
    id: randomUUID(),
    companyId,
    employeeCode: "B001",
    fullName: "テスト社員B",
    email: "employee-b@example.com",
  };

  // ========================================
  // ④ チームのデータを用意する
  // ========================================

  // 今回、社員Aがボードを開くチーム。
  const developmentTeam = {
    id: randomUUID(),
    companyId,
    name: "開発チーム",
  };

  // 別チームのチケットが混ざらないか確認するためのチーム。
  const salesTeam = {
    id: randomUUID(),
    companyId,
    name: "営業チーム",
  };

  // ========================================
  // ⑤ チケットのデータを準備する
  // ========================================

  // 検索結果と照合するため、表示されるチケットのIDを先に生成する。
  const todoId = randomUUID();        // 未着手
  const workingId = randomUUID();     // 作業中
  const doneId = randomUUID();        // 完了
  const salesTicketId = randomUUID(); // 営業チームのチケット

  // 開発チームのチケットで共通して使用する項目をまとめる。
  const developmentTicket = {
    // チケットが所属するチーム。
    teamId: developmentTeam.id,

    // チケットを起票した社員。
    createdByEmployeeId: employeeA.id,
  };

  // ========================================
  // ⑥ テスト用DBへの接続・データ登録
  // ========================================

  // 接続先がテスト用DBであることを確認し、
  // データ登録・削除専用のDB接続を取得する。
  const setupDb = await openTestSetupDb("task_board_api");

  try {
    // トランザクションを開始する。
    // 途中でエラーが発生した場合は登録処理をすべて取り消す。
    await setupDb.transaction(async (tx) => {

      // 運営者を1人登録する。
      await tx.insert(operators).values(operator);

      // 会社を1社登録する。
      await tx.insert(companies).values(company);

      // 社員を2人まとめて登録する。
      await tx.insert(employees).values([
        employeeA,
        employeeB,
      ]);

      // チームを2つまとめて登録する。
      await tx.insert(teams).values([
        developmentTeam,
        salesTeam,
      ]);

            // ========================================
      // ⑦ チーム所属情報を登録する
      // ========================================

      // 社員とチームの所属関係を3件まとめて登録する。
      await tx.insert(teamMemberships).values([
        {
          // 社員Aを開発チームのリーダーとして登録する。
          companyId,
          teamId: developmentTeam.id,
          employeeId: employeeA.id,
          role: "leader",
        },
        {
          // 社員Bを開発チームの一般メンバーとして登録する。
          companyId,
          teamId: developmentTeam.id,
          employeeId: employeeB.id,
          role: "member",
        },
        {
          // 社員Aを営業チームのリーダーとして登録する。
          companyId,
          teamId: salesTeam.id,
          employeeId: employeeA.id,
          role: "leader",
        },
      ]);
      // ========================================
      // ⑧ チケット10件を登録する
      // ========================================

      await tx.insert(tickets).values([

        // ----------------------------------------
        // 1件目：未着手・承認不要【表示対象】
        // ----------------------------------------
        {
          // 開発チームIDと起票者IDを展開する。
          ...developmentTicket,

          id: todoId,
          ticketNo: 1,
          title: "画面を設計する",
          approvalStatus: "not_required",
          workStatus: "todo",

          // 作成日時を現在から1日前に設定する。
          createdAt: sql`now() - interval '1 day'`,
        },

        // ----------------------------------------
        // 2件目：作業中・承認済み【表示対象】
        // ----------------------------------------
        {
          ...developmentTicket,

          id: workingId,
          ticketNo: 2,
          title: "検索処理を実装する",
          approvalStatus: "approved",
          workStatus: "in_progress",

          // 他の社員が担当しているチケットも表示されるか確認する。
          assigneeEmployeeId: employeeB.id,

          // 作業期限が正しく取得できるか確認する。
          dueOn: "2026-12-31",

          // 1件目と同じ作成日時にして並び順を確認する。
          createdAt: sql`now() - interval '1 day'`,
        },

        // ----------------------------------------
        // 3件目：完了から13日【表示対象】
        // ----------------------------------------
        {
          ...developmentTicket,

          id: doneId,
          ticketNo: 3,
          title: "仕様を確認する",
          approvalStatus: "approved",
          workStatus: "done",

          // 20日前に作成し、13日前に完了したチケット。
          createdAt: sql`now() - interval '20 days'`,
          completedAt: sql`now() - interval '13 days'`,
        },

        // ----------------------------------------
        // 4件目：承認待ち【表示対象外】
        // ----------------------------------------
        {
          ...developmentTicket,

          ticketNo: 4,
          title: "承認待ち",
          approvalStatus: "pending",

          // 承認前なので作業フェーズは設定しない。
          workStatus: null,
        },

        // ----------------------------------------
        // 5件目：差し戻し【表示対象外】
        // ----------------------------------------
        {
          ...developmentTicket,

          ticketNo: 5,
          title: "差し戻し",
          approvalStatus: "returned",
          workStatus: null,
        },

        // ----------------------------------------
        // 6件目：取り下げ済み【表示対象外】
        // ----------------------------------------
        {
          ...developmentTicket,

          ticketNo: 6,
          title: "取り下げ済み",
          approvalStatus: "withdrawn",
          workStatus: null,
        },

        // ----------------------------------------
        // 7件目：却下【表示対象外】
        // ----------------------------------------
        {
          ...developmentTicket,

          ticketNo: 7,
          title: "却下",
          approvalStatus: "rejected",
          workStatus: null,
        },

        // ----------------------------------------
        // 8件目：アーカイブ済み【表示対象外】
        // ----------------------------------------
        {
          ...developmentTicket,

          ticketNo: 8,
          title: "アーカイブ済み",
          approvalStatus: "approved",
          workStatus: "todo",

          // アーカイブ日時に現在日時を設定する。
          archivedAt: sql`now()`,
        },

        // ----------------------------------------
        // 9件目：完了から14日経過【表示対象外】
        // ----------------------------------------
        {
          ...developmentTicket,

          ticketNo: 9,
          title: "完了から14日経過",
          approvalStatus: "approved",
          workStatus: "done",

          // 20日前に作成し、14日前に完了したチケット。
          createdAt: sql`now() - interval '20 days'`,
          completedAt: sql`now() - interval '14 days'`,
        },

        // ----------------------------------------
        // 10件目：営業チーム【開発ボードの表示対象外】
        // ----------------------------------------
        {
          id: salesTicketId,

          // 別チームなので営業チームのIDを指定する。
          teamId: salesTeam.id,

          // チケット番号はチーム単位なので1番を使用できる。
          ticketNo: 1,

          createdByEmployeeId: employeeA.id,
          title: "見積書を作成する",
          approvalStatus: "not_required",
          workStatus: "todo",
        },
      ]);

    });

    // ========================================
    // ⑨ チケット検索処理の実行・取得結果の確認
    // ========================================

    try {

      // ----------------------------------------
      // 1. 社員Aが開発チームを検索する
      // ----------------------------------------

      // ログイン中の社員情報を用意する。
      const loginEmployee = {
        companyId,
        employeeId: employeeA.id,
      };

      // 実際に作成したチケット検索関数を呼び出す。
      // 検索が完了するまで待ち、結果をresultに格納する。
      const result = await listTicketsForBoard(
        loginEmployee,
        developmentTeam.id,
      );

      // 検索結果と期待するデータを比較する。
      // 件数・並び順・各項目の値が一致するか確認する。
      expect(result).toEqual([

        // 1件目：作業中のチケット
        {
          id: workingId,
          workStatus: "in_progress",
          title: "検索処理を実装する",
          assigneeEmployeeId: employeeB.id,
          dueDate: "2026-12-31",
        },

        // 2件目：未着手のチケット
        {
          id: todoId,
          workStatus: "todo",
          title: "画面を設計する",
          assigneeEmployeeId: null,
          dueDate: null,
        },

        // 3件目：完了から13日のチケット
        {
          id: doneId,
          workStatus: "done",
          title: "仕様を確認する",
          assigneeEmployeeId: null,
          dueDate: null,
        },
      ]);

      // ----------------------------------------
      // 2. 社員Aが営業チームを検索する
      // ----------------------------------------

      // 社員Aは営業チームにも所属している。
      const salesResult = await listTicketsForBoard(
        loginEmployee,
        salesTeam.id,
      );

      // 営業チームのチケット1件だけが取得できることを確認する。
      expect(salesResult).toEqual([
        {
          id: salesTicketId,
          workStatus: "todo",
          title: "見積書を作成する",
          assigneeEmployeeId: null,
          dueDate: null,
        },
      ]);

      // ----------------------------------------
      // 3. 未所属のチームを検索する
      // ----------------------------------------

      // 検索する社員を社員Bに変更する。
      const employeeBIdentity = {
        companyId,
        employeeId: employeeB.id,
      };

      // 社員Bは営業チームに所属していない。
      const unjoinedResult = await listTicketsForBoard(
        employeeBIdentity,
        salesTeam.id,
      );

      // 未所属なので検索結果が0件になることを確認する。
      expect(unjoinedResult).toEqual([]);

      // ----------------------------------------
      // 4. 会社IDが異なる場合
      // ----------------------------------------

      // 社員IDとチームIDは正しいまま、
      // 会社IDだけ別のUUIDに変更して検索する。
      const wrongCompanyResult = await listTicketsForBoard(
        {
          companyId: randomUUID(),
          employeeId: employeeA.id,
        },
        developmentTeam.id,
      );

      // 会社IDが一致しないため0件になることを確認する。
      expect(wrongCompanyResult).toEqual([]);

      // ----------------------------------------
      // 5. 脱退済みのチームを検索する
      // ----------------------------------------

      // 社員Bが過去に営業チームに所属していた記録を登録する。
      await setupDb.insert(teamMemberships).values({
        companyId,
        teamId: salesTeam.id,
        employeeId: employeeB.id,
        role: "member",

        // 30日前に加入した。
        joinedAt: sql`now() - interval '30 days'`,

        // 1日前に脱退した。
        leftAt: sql`now() - interval '1 day'`,
      });

      // 脱退済みの社員Bで営業チームを検索する。
      const formerMemberResult = await listTicketsForBoard(
        employeeBIdentity,
        salesTeam.id,
      );

      // 所属レコードが存在しても、脱退済みなら0件になる。
      expect(formerMemberResult).toEqual([]);

    } finally {

      // ========================================
      // ⑩ テストデータの削除処理
      // ========================================

      // 削除処理もトランザクションでまとめる。
      // 途中でエラーが発生した場合は削除をすべて取り消す。
      await setupDb.transaction(async (tx) => {

        // 今回作成した2つのチームIDを配列にまとめる。
        const teamIds = [
          developmentTeam.id,
          salesTeam.id,
        ];

        // ① 開発チームと営業チームのチケットを削除する。
        await tx.delete(tickets)
          .where(inArray(tickets.teamId, teamIds));

        // ② チーム所属情報を削除する。
        // テスト途中で登録した社員Bの脱退記録も削除する。
        await tx.delete(teamMemberships)
          .where(inArray(teamMemberships.teamId, teamIds));

        // ③ 開発チームと営業チームを削除する。
        await tx.delete(teams)
          .where(inArray(teams.id, teamIds));

        // ④ テスト会社に所属する社員を削除する。
        await tx.delete(employees)
          .where(eq(employees.companyId, companyId));

        // ⑤ テスト会社を削除する。
        await tx.delete(companies)
          .where(eq(companies.id, companyId));

        // ⑥ テスト用の運営者を削除する。
        await tx.delete(operators)
          .where(eq(operators.id, operatorId));

      });

    }

  } finally {
    // テストの成功・失敗にかかわらずDB接続を閉じる。
    await Promise.all([
      setupDb.$client.end(),
      closeDb(),
    ]);
  }

});