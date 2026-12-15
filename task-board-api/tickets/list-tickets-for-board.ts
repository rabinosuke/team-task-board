// DrizzleでSQLの検索条件や並び順を指定するための関数。
import {
  and,     // 複数の条件をすべて満たす（AND）
  desc,    // 降順に並べる。作成日時の新しい順に使用する
  eq,      // 指定した値と一致する（=）
  gt,      // 指定した値より大きい（>）
  inArray, // 指定した複数の値のいずれかに一致する（IN）
  isNull,  // 値がNULLであることを確認する（IS NULL）
  or,      // 複数の条件のいずれかを満たす（OR）
  sql,     // SQLを直接記述する。14日前の日時計算に使用する
} from "drizzle-orm";

// DB接続用の共通関数。
import { getDb } from "@team-task-board/db-client";

// ログイン中の社員が現在もチームに所属しているか確認する。
import { teamMemberships } from "../db/schema/teams";

// チケットテーブルの定義を読み込む。
import { tickets } from "../db/schema/tickets";

// チーム検索と共通の型を使い、会社IDと社員IDをセットで受け取る。
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { BoardTicket } from "@team-task-board/contracts/tickets";

// ログイン社員が現在所属するチームの、ボードに表示するチケットを取得する。
export async function listTicketsForBoard(
  employee: EmployeeIdentity, // ログイン社員の会社IDと社員ID
  teamId: string,            // 画面で選択したチームID
): Promise<BoardTicket[]> {
  // 共通部品からDB操作用のDrizzleを取得する。
  const db = getDb();

  const ticketQuery = db

    // SELECT：取得するカラムを指定する。
    .select({
      id: tickets.id,                                // チケットID
      workStatus: tickets.workStatus,                // 作業フェーズ
      title: tickets.title,                          // タイトル
      assigneeEmployeeId: tickets.assigneeEmployeeId, // 担当者ID
      dueDate: tickets.dueOn,                        // 作業期限
    })

    // FROM：検索対象のテーブルを指定する。
    .from(tickets)

    // INNER JOIN：チーム所属テーブルを内部結合する。
    .innerJoin(
      teamMemberships,
      and(
        // チケットと所属テーブルのチームIDが一致する。
        eq(teamMemberships.teamId, tickets.teamId),

        // ログイン社員の会社IDと一致する。
        eq(teamMemberships.companyId, employee.companyId),

        // ログイン社員の社員IDと一致する。
        eq(teamMemberships.employeeId, employee.employeeId),

        // 脱退日時がNULL。現在も所属している社員に限定する。
        isNull(teamMemberships.leftAt),
      ),
    )

    // WHERE：ボードに表示するチケットを絞り込む。
    .where(
      and(
        // 画面で選択したチームIDと一致する。
        eq(tickets.teamId, teamId),

        // 承認不要、または承認済みのチケットだけを取得する。
        inArray(tickets.approvalStatus, [
          "not_required",
          "approved",
        ]),

        // アーカイブされていないチケットだけを取得する。
        isNull(tickets.archivedAt),

        // 以下のどちらかの条件を満たす。
        or(
          // 完了日時がNULL。未着手または作業中。
          isNull(tickets.completedAt),

          // 完了してから14日経過していない。
          gt(
            tickets.completedAt,
            sql`now() - interval '14 days'`,
          ),
        ),
      ),
    )

    // ORDER BY：並び順を指定する。
    .orderBy(
      // 作成日時が新しい順。
      desc(tickets.createdAt),

      // 作成日時が同じ場合はチケット番号が大きい順。
      desc(tickets.ticketNo),
    );

  // SQLを実行して、検索結果が返ってくるまで待つ。
  const rows = await ticketQuery;

  // DB上は申請中だけ作業フェーズがNULLになる。表示対象の行では必須。
  return rows.map((row) => {
    if (row.workStatus === null) {
      throw new Error("ボードのチケットに作業フェーズがありません");
    }
    return { ...row, workStatus: row.workStatus };
  });
}
