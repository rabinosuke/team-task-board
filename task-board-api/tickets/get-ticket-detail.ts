import { and, eq } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { isUuid } from "@team-task-board/validation";

import { employees } from "../../platform-api/db/schema/accounts";
import { teamMemberships } from "../db/schema/teams";
import { tickets } from "../db/schema/tickets";
import { ticketFields, ticketQueryConditions } from "./ticket-query-conditions";

// ログイン中の社員が閲覧できるチケットを1件取得する。
export async function getTicketDetail(
  employee: EmployeeIdentity,
  teamId: string,
  ticketId: string,
) {

  // IDの形式が正しくなければ、DBに問い合わせない。
  if (!isUuid(teamId) || !isUuid(ticketId)) return null;

  // DB接続用のDrizzleを取得する。
  const db = getDb();
  const conditions = ticketQueryConditions(employee, teamId);

  // 検索結果の1件目をticketに格納する。
  const [ticket] = await db

    // 詳細画面に必要な情報を取得する。
    .select({
      ...ticketFields,
      ticketNo: tickets.ticketNo,
      description: tickets.description,
      archivedAt: tickets.archivedAt,
    })
    .from(tickets)
    .innerJoin(teamMemberships, conditions.membership)
    .leftJoin(employees, conditions.assignee)

    // 完了済み一覧・アーカイブ一覧から開く場合も、同じIDで検索できる。
    .where(and(conditions.visible, eq(tickets.id, ticketId)))
    .limit(1);

  // 取得できない場合はnullを返す。
  if (!ticket || ticket.workStatus === null) return null;

  // 取得したチケットの詳細情報を返す。
  return {
    ...ticket,
    workStatus: ticket.workStatus,

    // アーカイブ日時を文字列に変換する。
    archivedAt: ticket.archivedAt?.toISOString() ?? null,
  };
}
