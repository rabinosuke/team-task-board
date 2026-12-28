import { lockTeamRules } from "../teams/lock-team-rules";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { StatusChange } from "@team-task-board/board-contracts/tickets";
import { teamMemberships } from "../db/schema/teams";
import { ticketEvents } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { memberNames } from "../teams/member-names";
import { ticketQueryConditions } from "./ticket-query-conditions";

// 詳細パネルとドラッグのどちらも、同じ処理で作業フェーズを変更する。
export async function changeTicketStatus(
  employee: EmployeeIdentity,
  teamId: string,
  ticketId: string,
  change: StatusChange,
) {
  const conditions = ticketQueryConditions(employee, teamId);
  return getDb().transaction(async (tx) => {
    if (!await lockTeamRules(tx, employee.companyId, teamId)) return "missing";
    const [current] = await tx
      .select({
        workStatus: tickets.workStatus,
        assigneeEmployeeId: tickets.assigneeEmployeeId,
        canChangeStatus: conditions.canChangeStatus,
      })
      .from(tickets)
      .innerJoin(teamMemberships, conditions.membership)
      .where(and(conditions.visible, eq(tickets.id, ticketId)))
      .for("update", { of: tickets });

    if (!current || current.workStatus === null) return "missing";
    if (current.workStatus !== change.expectedWorkStatus ||
        current.assigneeEmployeeId !== change.expectedAssigneeEmployeeId) return "conflict";
    if (!current.canChangeStatus) return "forbidden";

    // 「完了」に入るたびに14日間の起点を更新する。完了から戻すときは解除する。
    // 完了時は現役でも再開時には脱退している場合がある。担当解除と再開を同時に確定する。
    let release = false;
    if (current.workStatus === "done" && current.assigneeEmployeeId) {
      const members = memberNames(employee.companyId, teamId);
      const [previous] = await tx.select({ leftAt: members.leftAt, name: members.fullName })
        .from(members).where(eq(members.id, current.assigneeEmployeeId));
      if (!previous) return "missing";
      if (previous.leftAt !== null) {
        release = true;
        await tx.insert(ticketEvents).values({
          ticketId, actorEmployeeId: employee.employeeId, eventType: "unassigned",
          occurredAt: sql`clock_timestamp()`,
          beforeValues: { assigneeEmployeeId: current.assigneeEmployeeId, assigneeName: previous.name },
          afterValues: { assigneeEmployeeId: null, assigneeName: null },
        });
      }
    }
    const next = change.workStatus;
    const now = sql`clock_timestamp()`;
    await tx.update(tickets).set({
      workStatus: next,
      ...(release ? { assigneeEmployeeId: null } : {}),
      completedAt: next === "done" ? now : null,
      updatedAt: now,
    }).where(eq(tickets.id, ticketId));

    await tx.insert(ticketEvents).values({
      ticketId,
      actorEmployeeId: employee.employeeId,
      eventType: "status_changed",
      occurredAt: now,
      beforeValues: { workStatus: current.workStatus },
      afterValues: { workStatus: next },
    });
    return "saved";
  });
}
