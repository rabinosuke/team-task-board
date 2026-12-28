import { lockTeamRules } from "../teams/lock-team-rules";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { AssignmentChange, TicketAssignment } from "@team-task-board/board-contracts/tickets";
import { getDb } from "@team-task-board/db-client";
import { isUuid } from "@team-task-board/validation";
import { and, eq, sql } from "drizzle-orm";
import { teamMemberships } from "../db/schema/teams";
import { ticketEvents } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { getTicketActionPermissions } from "../teams/get-ticket-permissions";
import { listActiveAssignees } from "../teams/list-assignee-options";
import { ticketQueryConditions } from "./ticket-query-conditions";

// 操作の種類はクライアントに選ばせず、現在の担当・変更先・本人の組み合わせで決める。
function assignmentEvent(
  before: string | null,
  after: string | null,
  viewerId: string,
  permissions: Omit<TicketAssignment, "options">,
) {
  if (before === null) {
    if (after === viewerId) return permissions.canClaim ? "claimed" : null;
    return permissions.canAssign ? "assigned" : null;
  }
  if (after === null) return permissions.canUnassign ? "unassigned" : null;
  return permissions.canReassign ? "reassigned" : null;
}

export async function changeTicketAssignee(
  employee: EmployeeIdentity,
  teamId: string,
  ticketId: string,
  change: AssignmentChange,
) {
  if (!isUuid(teamId) || !isUuid(ticketId)) return "missing";
  const conditions = ticketQueryConditions(employee, teamId);

  return getDb().transaction(async (tx) => {
    if (!await lockTeamRules(tx, employee.companyId, teamId)) return "missing";
    // 同じチケットを先に更新している人がいれば、確定を待って最新の担当を読む。
    const [ticket] = await tx
      .select({
        assigneeEmployeeId: tickets.assigneeEmployeeId,
        assigneeName: conditions.fields.assigneeName,
        archivedAt: tickets.archivedAt,
      })
      .from(tickets)
      .innerJoin(teamMemberships, conditions.membership)
      .leftJoin(conditions.assignees, conditions.assignee)
      .where(and(conditions.visible, eq(tickets.id, ticketId)))
      .for("update", { of: tickets });

    if (!ticket) return "missing";
    const permissions = await getTicketActionPermissions(employee, teamId, ticket, tx);
    if (!permissions) return "missing";

    const before = ticket.assigneeEmployeeId;
    const after = change.assigneeEmployeeId?.toLowerCase() ?? null;
    if (before !== (change.expectedAssigneeEmployeeId?.toLowerCase() ?? null)) return "conflict";
    if (before === after) return "invalid";

    const eventType = assignmentEvent(before, after, employee.employeeId, permissions.assignment);
    if (!eventType) return "forbidden";

    // 画面を開いた後にチームを離れた人も候補から外す。
    const [target] = after ? await listActiveAssignees(employee, teamId, tx, after) : [];
    if (after && !target) return "invalid";

    // 作業フェーズと完了日時は変更しない。履歴の追加に失敗したら更新も取り消される。
    await tx.update(tickets).set({
      assigneeEmployeeId: after,
      updatedAt: sql`clock_timestamp()`,
    }).where(eq(tickets.id, ticketId));

    await tx.insert(ticketEvents).values({
      ticketId,
      actorEmployeeId: employee.employeeId,
      eventType,
      occurredAt: sql`clock_timestamp()`,
      beforeValues: { assigneeEmployeeId: before, assigneeName: ticket.assigneeName },
      afterValues: { assigneeEmployeeId: after, assigneeName: target?.fullName ?? null },
    });
    return "saved";
  });
}
