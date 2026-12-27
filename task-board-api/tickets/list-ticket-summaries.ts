import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import { employees } from "../../platform-api/db/schema/accounts";
import { teamMemberships } from "../db/schema/teams";
import { tickets } from "../db/schema/tickets";
import { ticketFields, ticketQueryConditions } from "./ticket-query-conditions";

// 一覧の対象と日時の基準を切り替える。どちらもボードの14日制限は適用しない。
export function listTicketSummaries(
  employee: EmployeeIdentity,
  teamId: string,
  view: "completed" | "archived",
) {
  const conditions = ticketQueryConditions(employee, teamId);
  const archived = view === "archived";
  return getDb()
    .select({
      ...ticketFields,
      ticketNo: tickets.ticketNo,
      completedAt: tickets.completedAt,
      archivedAt: tickets.archivedAt,
    })
    .from(tickets)
    .innerJoin(teamMemberships, conditions.membership)
    .leftJoin(employees, conditions.assignee)
    .where(and(conditions.visible, archived ? isNotNull(tickets.archivedAt) : eq(tickets.workStatus, "done")))
    .orderBy(desc(archived ? tickets.archivedAt : tickets.completedAt), desc(tickets.ticketNo));
}
