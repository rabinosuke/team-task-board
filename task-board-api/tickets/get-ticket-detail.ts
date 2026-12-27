import { readSnapshot } from "../db/read-snapshot";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { TicketDetail } from "@team-task-board/board-contracts/tickets";
import { isUuid } from "@team-task-board/validation";
import { memberNames } from "../teams/member-names";
import { teamMemberships } from "../db/schema/teams";
import { ticketAttachments } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { getTicketActionPermissions } from "../teams/get-ticket-permissions";
import { listActiveAssignees } from "../teams/list-assignee-options";
import { listTicketEvents } from "./list-ticket-events";
import { activeTicketAttachment, ticketQueryConditions } from "./ticket-query-conditions";

// ログイン中の社員が閲覧できるチケットに、添付一覧と変更履歴をまとめる。
export async function getTicketDetail(
  employee: EmployeeIdentity,
  teamId: string,
  ticketId: string,
): Promise<TicketDetail | null> {
  if (!isUuid(teamId) || !isUuid(ticketId)) return null;

  return getDb().transaction(async db => {
    const conditions = ticketQueryConditions(employee, teamId);
    const uploader = memberNames(employee.companyId, teamId, "uploader");
    const rows = await db
      .select({
        ticket: {
          ...conditions.fields,
          canChangeStatus: conditions.canChangeStatus,
          ticketNo: tickets.ticketNo,
          description: tickets.description,
          archivedAt: tickets.archivedAt,
        },
        attachment: {
          id: ticketAttachments.id,
          fileName: ticketAttachments.fileName,
          uploadedByEmployeeId: ticketAttachments.uploadedByEmployeeId,
          sizeBytes: ticketAttachments.sizeBytes,
          uploadedAt: ticketAttachments.uploadedAt,
        },
        uploaderName: uploader.fullName,
      })
      .from(tickets)
      .innerJoin(teamMemberships, conditions.membership)
      .leftJoin(conditions.assignees, conditions.assignee)
      // 削除条件をJOIN側に置き、添付が0件・全件削除済みでもチケットを残す。
      .leftJoin(ticketAttachments, activeTicketAttachment)
      .leftJoin(uploader, and(
        eq(uploader.companyId, teamMemberships.companyId),
        eq(uploader.id, ticketAttachments.uploadedByEmployeeId),
      ))
      .where(and(conditions.visible, eq(tickets.id, ticketId)))
      .orderBy(asc(ticketAttachments.uploadedAt), asc(ticketAttachments.id));

    const ticket = rows[0]?.ticket;
    if (!ticket || ticket.workStatus === null) return null;

    // 添付と履歴を同時にJOINすると、添付件数 × 履歴件数の行ができるので分けて取得する。
    const [events, permissions] = await Promise.all([
      listTicketEvents(employee, teamId, ticketId, db),
      getTicketActionPermissions(employee, teamId, ticket, db),
    ]);
    if (!permissions) return null;

    // 添付者の内部IDは権限判定にだけ使い、ファイルごとの削除可否を返す。
    const attachments = rows.flatMap(({ attachment, uploaderName }) => attachment ? [{
      id: attachment.id,
      fileName: attachment.fileName,
      sizeBytes: attachment.sizeBytes,
      uploaderName,
      canDelete: permissions.canDeleteAttachment(attachment.uploadedByEmployeeId),
      uploadedAt: attachment.uploadedAt.toISOString(),
    }] : []);

    // 未割当から本人への変更は「自分が引き受ける」に一本化する。
    const excludedId = ticket.assigneeEmployeeId ?? employee.employeeId;
    const { canEdit, assignment } = permissions;
    const options = assignment.canAssign || assignment.canReassign
      ? (await listActiveAssignees(employee, teamId, db)).filter((p) => p.employeeId !== excludedId)
      : [];

    return {
      ...ticket,
      workStatus: ticket.workStatus,
      archivedAt: ticket.archivedAt?.toISOString() ?? null,
      attachments,
      canEdit,
      canArchive: permissions.canArchive,
      assignment: { ...assignment, options },
      events,
    };
  }, readSnapshot);
}
