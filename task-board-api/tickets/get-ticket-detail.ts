import { and, asc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@team-task-board/db-client";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { TicketDetail } from "@team-task-board/board-contracts/tickets";
import { isUuid } from "@team-task-board/validation";
import { employees } from "../../platform-api/db/schema/accounts";
import { teamMemberships } from "../db/schema/teams";
import { ticketAttachments } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { activeTicketAttachment, ticketFields, ticketQueryConditions } from "./ticket-query-conditions";

// 担当者と添付者は別人の場合があるため、社員テーブルを別名でも使う。
const uploader = alias(employees, "uploader");

// ログイン中の社員が閲覧できるチケットと添付一覧を1回の検索で取得する。
export async function getTicketDetail(
  employee: EmployeeIdentity,
  teamId: string,
  ticketId: string,
): Promise<TicketDetail | null> {
  if (!isUuid(teamId) || !isUuid(ticketId)) return null;

  const conditions = ticketQueryConditions(employee, teamId);
  const rows = await getDb()
    .select({
      ticket: {
        ...ticketFields,
        ticketNo: tickets.ticketNo,
        description: tickets.description,
        archivedAt: tickets.archivedAt,
      },
      attachment: {
        id: ticketAttachments.id,
        fileName: ticketAttachments.fileName,
        sizeBytes: ticketAttachments.sizeBytes,
        uploadedAt: ticketAttachments.uploadedAt,
      },
      uploaderName: uploader.fullName,
    })
    .from(tickets)
    .innerJoin(teamMemberships, conditions.membership)
    .leftJoin(employees, conditions.assignee)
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

  // チケット本体は1件。添付ごとに増えた行を配列にまとめる。
  const attachments = rows.flatMap(({ attachment, uploaderName }) => attachment ? [{
    ...attachment,
    uploaderName,
    uploadedAt: attachment.uploadedAt.toISOString(),
  }] : []);

  return {
    ...ticket,
    workStatus: ticket.workStatus,
    archivedAt: ticket.archivedAt?.toISOString() ?? null,
    attachments,
  };
}
