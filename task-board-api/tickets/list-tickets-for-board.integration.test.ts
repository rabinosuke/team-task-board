import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect } from "vitest";
import { teamMemberships } from "../db/schema/teams";
import { tickets } from "../db/schema/tickets";
// 添付資料テーブルを読み込む。
import { ticketAttachments } from "../db/schema/ticket-creation";
import { dbTest } from "../test/board-db-test";
import { listTicketsForBoard } from "./list-tickets-for-board";

dbTest("所属チームの表示対象チケットだけを取得する", async ({ setupDb, board }) => {
  expect.hasAssertions();

  // 運営者・会社・社員2人・チーム2件と社員Aの開発チーム所属は登録済み。
  const { companyId, employeeA, employeeB, developmentTeam, salesTeam } = board;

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

  // このケースで必要な所属とチケットをまとめて追加する。
  await setupDb.transaction(async (tx) => {
    await tx.insert(teamMemberships).values([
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
    // チケット10件を登録する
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

        // 2件目と同じ担当者でも、どちらのチケットにも氏名を付ける。
        assigneeEmployeeId: employeeB.id,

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

    // 添付資料のテストデータで共通の項目。
    const file = {
      uploadedByEmployeeId: employeeA.id,
      fileName: "資料.txt",
      mediaType: "text/plain",
      sizeBytes: 100,
    };

    // 添付資料を3件登録する。
    await tx.insert(ticketAttachments).values([

      // 作業中のチケットに有効な添付資料を2件登録する。
      {
        ...file,
        ticketId: workingId,
        storageKey: randomUUID(),
      },
      {
        ...file,
        ticketId: workingId,
        storageKey: randomUUID(),
      },

      // 未着手のチケットには削除済みの添付資料を登録する。
      {
        ...file,
        ticketId: todoId,
        storageKey: randomUUID(),
        deletedAt: new Date(),
      },
    ]);
  });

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
      assigneeName: employeeB.fullName,
      dueDate: "2026-12-31",
      canChangeStatus: true,
      hasAttachments: true,
    },

    // 2件目：未着手のチケット
    {
      id: todoId,
      workStatus: "todo",
      title: "画面を設計する",
      assigneeEmployeeId: null,
      assigneeName: null,
      dueDate: null,
      canChangeStatus: true,
      hasAttachments: false,
    },

    // 3件目：完了から13日のチケット
    {
      id: doneId,
      workStatus: "done",
      title: "仕様を確認する",
      assigneeEmployeeId: employeeB.id,
      assigneeName: employeeB.fullName,
      dueDate: null,
      canChangeStatus: true,
      hasAttachments: false,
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
      assigneeName: null,
      dueDate: null,
      canChangeStatus: true,
      hasAttachments: false,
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
});
