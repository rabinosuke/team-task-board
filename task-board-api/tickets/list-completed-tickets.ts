import { and, desc, eq } from "drizzle-orm";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { CompletedTicket } from "@team-task-board/board-contracts/tickets";
import { getDb } from "@team-task-board/db-client";
import { employees } from "../../platform-api/db/schema/accounts";
import { teamMemberships } from "../db/schema/teams";
import { tickets } from "../db/schema/tickets";
import { ticketFields, ticketQueryConditions } from "./ticket-query-conditions";

export async function listCompletedTickets(
  employee: EmployeeIdentity,
  teamId: string,
): Promise<CompletedTicket[]> {
  const conditions = ticketQueryConditions(employee, teamId);
  const rows = await getDb()
    .select({
      ...ticketFields,
      ticketNo: tickets.ticketNo,
      completedAt: tickets.completedAt,
      archivedAt: tickets.archivedAt,
    })
    .from(tickets)
    .innerJoin(teamMemberships, conditions.membership)
    .leftJoin(employees, conditions.assignee)
    // 履歴に完了の記録があっても、再開していれば対象外。期間・アーカイブで絞らない。
    .where(and(conditions.visible, eq(tickets.workStatus, "done")))
    .orderBy(desc(tickets.completedAt), desc(tickets.ticketNo));

  return rows.map((row): CompletedTicket => {
    if (row.workStatus !== "done" || !row.completedAt) {
      throw new Error("完了済みチケットのステータスと完了日時が一致しません。");
    }
    return {
      ...row,
      workStatus: row.workStatus,
      completedAt: row.completedAt.toISOString(),
      archivedAt: row.archivedAt?.toISOString() ?? null,
    };
  });
}
