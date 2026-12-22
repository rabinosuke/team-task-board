import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { isUuid } from "@team-task-board/validation";

import { employees } from "../../platform-api/db/schema/accounts";
import { teamMemberships } from "../db/schema/teams";
import { tickets } from "../db/schema/tickets";
import { activeMembershipCondition } from "../teams/active-membership";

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

  // 検索結果の1件目をticketに格納する。
  const [ticket] = await db

    // 詳細画面に必要な情報を取得する。
    .select({
      id: tickets.id,
      ticketNo: tickets.ticketNo,
      title: tickets.title,
      description: tickets.description,
      workStatus: tickets.workStatus,
      assigneeEmployeeId: tickets.assigneeEmployeeId,
      assigneeName: employees.fullName,
      dueDate: tickets.dueOn,
      archivedAt: tickets.archivedAt,
    })

    // チケットテーブルを検索する。
    .from(tickets)

    // 同じ会社の本人が、現在もこのチームに所属しているか確認する。
    .innerJoin(
      teamMemberships,
      and(
        eq(teamMemberships.teamId, tickets.teamId),
        activeMembershipCondition(employee),
      ),
    )

    // 担当者が未割当でもチケットは取得する。
    .leftJoin(
      employees,
      and(
        eq(employees.companyId, teamMemberships.companyId),
        eq(employees.id, tickets.assigneeEmployeeId),
      ),
    )

    // 取得対象のチケットを絞り込む。
    .where(
      and(
        // 指定されたチームに所属するチケット。
        eq(tickets.teamId, teamId),

        // クリックしたチケットのIDと一致する。
        eq(tickets.id, ticketId),

        // 承認不要または承認済みのチケットに限定する。
        inArray(tickets.approvalStatus, [
          "not_required",
          "approved",
        ]),
      ),
    )

    // 最大1件取得する。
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