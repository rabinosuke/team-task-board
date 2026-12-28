import { lockTeamRules } from "../teams/lock-team-rules";
import { and, eq, sql } from "drizzle-orm";
import type { ArchiveChange } from "@team-task-board/board-contracts/tickets";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import { teamMemberships } from "../db/schema/teams";
import { ticketEvents } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { getTicketActionPermissions } from "../teams/get-ticket-permissions";
import { ticketQueryConditions } from "./ticket-query-conditions";

export async function changeTicketArchive(
  employee: EmployeeIdentity,
  teamId: string,
  ticketId: string,
  change: ArchiveChange,
) {
  const conditions = ticketQueryConditions(employee, teamId);
  return getDb().transaction(async (tx) => {
    if (!await lockTeamRules(tx, employee.companyId, teamId)) return "missing";
    const [current] = await tx.select({
      archivedAt: tickets.archivedAt,
      assigneeEmployeeId: tickets.assigneeEmployeeId,
    })
      .from(tickets)
      .innerJoin(teamMemberships, conditions.membership)
      .where(and(conditions.visible, eq(tickets.id, ticketId)))
      .for("update", { of: tickets });

    if (!current) return "missing";
    const permissions = await getTicketActionPermissions(employee, teamId, current, tx);
    if (!permissions) return "missing";
    if (!permissions.canArchive) return "forbidden";

    // 二重送信や、別の人が再アーカイブした後の古い解除操作を防ぐ。
    if ((current.archivedAt?.toISOString() ?? null) !== change.expectedArchivedAt) return "conflict";

    // 担当者・作業フェーズ・完了日時は変えない。14日間の起点も維持する。
    const archive = change.action === "archive";
    const now = sql`statement_timestamp()`;
    const [saved] = await tx.update(tickets).set({
      archivedAt: archive ? now : null,
      updatedAt: now,
    }).where(eq(tickets.id, ticketId)).returning({ changedAt: tickets.updatedAt });

    await tx.insert(ticketEvents).values({
      ticketId,
      actorEmployeeId: employee.employeeId,
      eventType: archive ? "archived" : "unarchived",
      occurredAt: saved.changedAt,
    });
    return "saved";
  });
}
