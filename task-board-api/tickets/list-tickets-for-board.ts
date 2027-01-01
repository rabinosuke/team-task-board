// DrizzleでSQLの検索条件や並び順を指定するための関数。
import {
  asc,
  and,     // 複数の条件をすべて満たす（AND）
  desc,    // 降順に並べる。作成日時の新しい順に使用する
  gt,      // 指定した値より大きい（>）
  isNull,  // 値がNULLであることを確認する（IS NULL）
  or,      // 複数の条件のいずれかを満たす（OR）
  sql,     // 添付の有無と14日前の日時計算に使用する
} from "drizzle-orm";

// DB接続用の共通関数。
import { getDb } from "@team-task-board/db-client";

// 共通基盤が管理している社員マスタの定義を、担当者名の参照に使う。

// ログイン中の社員が現在もチームに所属しているか確認する。
import { teamMemberships } from "../db/schema/teams";
import { activeTicketAttachment, ticketQueryConditions } from "./ticket-query-conditions";

// チケットテーブルの定義を読み込む。
import { tickets } from "../db/schema/tickets";
// 添付資料の有無を確認するために使う。
import { ticketAttachments } from "../db/schema/ticket-creation";

// チーム検索と共通の型を使い、会社IDと社員IDをセットで受け取る。
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { DEFAULT_BOARD_SORT, type BoardSortOrder, type BoardTicket } from "@team-task-board/board-contracts/tickets";

// 同時刻・同一期限でも再取得のたびに順序が変わらないよう、最後はチーム内の番号で比較する。
function orderCards(order: BoardSortOrder) {
  if (order === "oldest_first") return [asc(tickets.createdAt), asc(tickets.ticketNo)];
  const newest = [desc(tickets.createdAt), desc(tickets.ticketNo)];
  return order === "due_soonest" ? [sql`${tickets.dueOn} asc nulls last`, ...newest] : newest;
}

// ログイン社員が現在所属するチームの、ボードに表示するチケットを取得する。
export async function listTicketsForBoard(
  employee: EmployeeIdentity, // ログイン社員の会社IDと社員ID
  teamId: string,            // 画面で選択したチームID
  db: Pick<ReturnType<typeof getDb>, "select"> = getDb(),
  sortOrder: BoardSortOrder = DEFAULT_BOARD_SORT,
): Promise<BoardTicket[]> {
  const conditions = ticketQueryConditions(employee, teamId);

  const ticketQuery = db

    // SELECT：取得するカラムを指定する。
    .select({
      ...conditions.fields,
      canChangeStatus: conditions.canChangeStatus,

      // 削除されていない添付資料が1件でもあればtrue。
      hasAttachments: sql<boolean>`EXISTS (
        SELECT 1
        FROM ${ticketAttachments}
        WHERE ${activeTicketAttachment}
      )`,
    })

    // FROM：検索対象のテーブルを指定する。
    .from(tickets)

    .innerJoin(teamMemberships, conditions.membership)
    .leftJoin(conditions.assignees, conditions.assignee)

    // ボードでは、公開済みのチケットからさらに表示対象を絞る。
    .where(
      and(
        conditions.visible,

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

    .orderBy(...orderCards(sortOrder));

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
