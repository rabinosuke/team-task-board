import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { ASSIGNMENT_EVENTS, EDIT_FIELDS, isTicketEventType, isWorkStatus, type TicketEvent } from "@team-task-board/board-contracts/tickets";
import type { getDb } from "@team-task-board/db-client";
import { memberNames } from "../teams/member-names";
import { teamMemberships } from "../db/schema/teams";
import { ticketEvents } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { ticketQueryConditions } from "./ticket-query-conditions";

// 詳細で検査済みのIDを使い、取得時点の所属とチケットの公開状態を再確認する。
export async function listTicketEvents(
  employee: EmployeeIdentity,
  teamId: string,
  ticketId: string,
  db: Pick<ReturnType<typeof getDb>, "select">,
): Promise<TicketEvent[]> {
  const conditions = ticketQueryConditions(employee, teamId);
  const employees = memberNames(employee.companyId, teamId, "actors");
  const rows = await db
    .select({
      eventType: ticketEvents.eventType,
      actorName: employees.fullName,
      occurredAt: ticketEvents.occurredAt,
      // 公開後の編集は変更した項目名だけを返す。本文や申請時の値を渡さない。
      title: sql<boolean>`${ticketEvents.afterValues} ? 'title'`,
      description: sql<boolean>`${ticketEvents.afterValues} ? 'description'`,
      dueDate: sql<boolean>`${ticketEvents.afterValues} ? 'dueDate'`,
      beforeWorkStatus: sql<string | null>`${ticketEvents.beforeValues}->>'workStatus'`,
      afterWorkStatus: sql<string | null>`${ticketEvents.afterValues}->>'workStatus'`,
      beforeName: sql<string | null>`${ticketEvents.beforeValues}->>'assigneeName'`,
      afterName: sql<string | null>`${ticketEvents.afterValues}->>'assigneeName'`,
    })
    .from(tickets)
    .innerJoin(teamMemberships, conditions.membership)
    .innerJoin(ticketEvents, eq(ticketEvents.ticketId, tickets.id))
    .leftJoin(employees, and(
      eq(employees.companyId, teamMemberships.companyId),
      eq(employees.id, ticketEvents.actorEmployeeId),
    ))
    .where(and(
      conditions.visible,
      eq(tickets.id, ticketId),
      // 承認済みでも、申請・差し戻し・再提出の経緯は通常の詳細に出さない。
      or(
        inArray(ticketEvents.eventType, ["edited", "attachment_added", "attachment_deleted", "archived", "unarchived"]),
        eq(ticketEvents.eventType, "status_changed"),
        inArray(ticketEvents.eventType, ASSIGNMENT_EVENTS),
        and(eq(tickets.approvalStatus, "not_required"), eq(ticketEvents.eventType, "created")),
        and(eq(tickets.approvalStatus, "approved"), eq(ticketEvents.eventType, "approved")),
      ),
    ))
    .orderBy(asc(ticketEvents.occurredAt), asc(ticketEvents.id));

  return rows.map((row) => {
    const { eventType, actorName, occurredAt, beforeName, afterName } = row;
    if (!isTicketEventType(eventType)) throw new Error("公開対象外の操作です。");
    const common = { actorName, occurredAt: occurredAt.toISOString() };
    if (eventType === "created" || eventType === "approved" ||
        eventType === "archived" || eventType === "unarchived" ||
        eventType === "attachment_added" || eventType === "attachment_deleted") {
      return { eventType, ...common };
    }
    if (eventType === "status_changed") {
      const { beforeWorkStatus, afterWorkStatus } = row;
      if (!isWorkStatus(beforeWorkStatus) || !isWorkStatus(afterWorkStatus) || beforeWorkStatus === afterWorkStatus) {
        throw new Error("ステータス変更の履歴が正しくありません。");
      }
      return { eventType, ...common, beforeWorkStatus, afterWorkStatus };
    }
    if (eventType === "edited") {
      return { eventType, ...common, fields: EDIT_FIELDS.filter((field) => row[field]) };
    }
    return {
      eventType,
      ...common,
      beforeAssigneeName: eventType === "reassigned" || eventType === "unassigned"
        ? beforeName ?? "氏名未取得" : null,
      afterAssigneeName: eventType === "unassigned" ? null : afterName ?? "氏名未取得",
    };
  });
}
