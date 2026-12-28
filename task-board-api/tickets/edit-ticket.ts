import { lockTeamRules } from "../teams/lock-team-rules";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { EDIT_FIELDS, type TicketEdit } from "@team-task-board/board-contracts/tickets";
import { teamMemberships } from "../db/schema/teams";
import { ticketEvents } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { getTicketActionPermissions } from "../teams/get-ticket-permissions";
import { ticketQueryConditions } from "./ticket-query-conditions";

// APIで検査済みの3項目だけを、変更履歴と同じトランザクションで保存する。
export async function editTicket(
  employee: EmployeeIdentity,
  teamId: string,
  ticketId: string,
  { expected, changes }: TicketEdit,
) {
  const conditions = ticketQueryConditions(employee, teamId);
  return getDb().transaction(async (tx) => {
    if (!await lockTeamRules(tx, employee.companyId, teamId)) return "missing";
    // 先に保存中の人がいれば、その更新が確定してから最新の内容を読む。
    const [current] = await tx.select({
      title: tickets.title,
      description: tickets.description,
      dueDate: tickets.dueOn,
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
    if (!permissions.canEdit) return "forbidden";

    // 担当やステータスだけの変更とは競合させない。
    if (EDIT_FIELDS.some((field) => current[field] !== expected[field])) return "conflict";

    // ブラウザのtextareaが改行をLFに変えても、改行形式だけの変更は記録しない。
    const description = current.description?.replace(/\r\n?/g, "\n") === changes.description
      ? current.description : changes.description;
    const next = { ...changes, description };
    const fields = EDIT_FIELDS.filter((field) => current[field] !== next[field]);
    if (fields.length === 0) return "unchanged";

    await tx.update(tickets).set({
      title: next.title,
      description: next.description,
      dueOn: next.dueDate,
      updatedAt: sql`clock_timestamp()`,
    }).where(eq(tickets.id, ticketId));

    // 過去の値をクライアントに任せず、ロックした行から変更分だけ記録する。
    await tx.insert(ticketEvents).values({
      ticketId,
      actorEmployeeId: employee.employeeId,
      eventType: "edited",
      occurredAt: sql`clock_timestamp()`,
      beforeValues: Object.fromEntries(fields.map((field) => [field, current[field]])),
      afterValues: Object.fromEntries(fields.map((field) => [field, next[field]])),
    });
    return "saved";
  });
}
