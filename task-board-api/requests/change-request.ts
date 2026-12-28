import { lockTeamRules } from "../teams/lock-team-rules";
import { isAbsolute } from "node:path";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import { MAX_ATTACHMENTS } from "@team-task-board/board-contracts/attachments";
import { requestActions, type Decision } from "@team-task-board/board-contracts/requests";
import { ticketAttachments, ticketEvents } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { listActiveAssignees } from "../teams/list-assignee-options";
import { storeTicketAttachments } from "../tickets/store-ticket-attachments";
import type { TicketInput } from "../tickets/validate-ticket";
import { applicant, requestAccess, requestVersion } from "./request-access";

export type Resubmission = {
  action: "resubmit";
  version: string;
  input: TicketInput;
  remove: string[];
};

const transitions = {
  approve: { status: "approved", event: "approved" },
  return: { status: "returned", event: "returned" },
  reject: { status: "rejected", event: "rejected" },
  withdraw: { status: "withdrawn", event: "withdrawn" },
  resubmit: { status: "pending", event: "resubmitted" },
} as const;

export async function changeRequest(employee: EmployeeIdentity, teamId: string, id: string, change: Decision | Resubmission) {
  return getDb().transaction(async tx => {
    if (!await lockTeamRules(tx, employee.companyId, teamId)) return "missing";
    // 同じ申請への操作を直列化する。ロック待ちの間の権限変更も反映する。
    const initial = await requestAccess(tx, employee, teamId);
    if (!initial) return "missing";
    const [current] = await tx.select({
      version: requestVersion, status: tickets.approvalStatus, title: tickets.title,
      description: tickets.description, dueDate: tickets.dueOn,
      mine: initial.mine, applicantId: tickets.createdByEmployeeId,
    }).from(tickets).where(and(initial.visible, eq(tickets.id, id))).for("update");
    if (!current || current.status === "not_required") return "missing";

    const access = await requestAccess(tx, employee, teamId);
    if (!access || (!current.mine && !access.canReview)) return "missing";
    if (current.version !== change.version) return "conflict";
    const [creator] = await tx.select({ active: access.applicantActive }).from(applicant)
      .where(and(eq(applicant.companyId, employee.companyId), eq(applicant.teamId, teamId), eq(applicant.employeeId, current.applicantId)));
    if (!creator) return "missing";
    const actions = requestActions({ status: current.status, mine: current.mine, applicantActive: creator.active }, access.canReview);
    if (!actions[change.action]) return "forbidden";

    const assignee = change.action === "approve" ? change.assigneeEmployeeId : null;
    if (assignee) {
      if (!access.canAssign) return "forbidden";
      if (!(await listActiveAssignees(employee, teamId, tx, assignee)).length) return "invalid-assignee";
    }

    const root = process.env.TICKET_ATTACHMENT_DIR ?? "";
    if (change.action === "resubmit") {
      const active = and(eq(ticketAttachments.ticketId, id), isNull(ticketAttachments.deletedAt));
      const files = await tx.select({ id: ticketAttachments.id }).from(ticketAttachments).where(active);
      if (change.remove.some(key => !files.some(file => file.id === key))) return "conflict";
      if (files.length - change.remove.length + change.input.attachments.length > MAX_ATTACHMENTS) return "too-many";
      if (change.input.attachments.length && !isAbsolute(root)) throw new Error("添付資料の保存先が未設定です。");
      if (change.remove.length) {
        await tx.update(ticketAttachments).set({ deletedAt: sql`clock_timestamp()` })
          .where(and(active, inArray(ticketAttachments.id, change.remove)));
      }
    }

    // 同じID・番号のまま、承認のときだけボードの未着手へ移す。
    const previous = { title: current.title, description: current.description, dueDate: current.dueDate };
    const revision = change.action === "resubmit" ? {
      title: change.input.title, description: change.input.description, dueDate: change.input.dueOn,
    } : null;
    const transition = transitions[change.action];
    await tx.update(tickets).set({
      approvalStatus: transition.status, workStatus: change.action === "approve" ? "todo" : null,
      assigneeEmployeeId: assignee, updatedAt: sql`clock_timestamp()`,
      ...(revision && { title: revision.title, description: revision.description, dueOn: revision.dueDate }),
    }).where(eq(tickets.id, id));

    await tx.insert(ticketEvents).values({
      ticketId: id, actorEmployeeId: employee.employeeId, eventType: transition.event,
      occurredAt: sql`clock_timestamp()`,
      reason: "reason" in change ? change.reason.trim() : null,
      beforeValues: revision ? previous : null,
      afterValues: change.action === "approve" ? previous : revision,
    });
    if (change.action === "resubmit") {
      await storeTicketAttachments(tx, root, id, employee.employeeId, change.input.attachments);
    }
    return "saved";
  });
}
