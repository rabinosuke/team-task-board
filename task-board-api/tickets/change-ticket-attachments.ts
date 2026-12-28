import { lockTeamRules } from "../teams/lock-team-rules";
import { identifyOperation, previousOperation } from "./ticket-operation";
import { isAbsolute } from "node:path";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { MAX_ATTACHMENTS } from "@team-task-board/board-contracts/attachments";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import { teamMemberships } from "../db/schema/teams";
import { ticketAttachments, ticketEvents } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { getTicketActionPermissions } from "../teams/get-ticket-permissions";
import { storeTicketAttachments } from "./store-ticket-attachments";
import { ticketQueryConditions } from "./ticket-query-conditions";
import type { TicketInput } from "./validate-ticket";

type Reader = Pick<ReturnType<typeof getDb>, "select">;

// アップロードの検査前と、チケットの行をロックした保存時に共通の条件を使う。
export async function getAttachmentPermissions(
  employee: EmployeeIdentity, teamId: string, ticketId: string, tx?: Reader,
) {
  const db = tx ?? getDb();
  const conditions = ticketQueryConditions(employee, teamId);
  const query = db.select({
    archivedAt: tickets.archivedAt,
    assigneeEmployeeId: tickets.assigneeEmployeeId,
  })
    .from(tickets)
    .innerJoin(teamMemberships, conditions.membership)
    .where(and(conditions.visible, eq(tickets.id, ticketId)));
  const [ticket] = await (tx ? query.for("update", { of: tickets }) : query);
  return ticket ? getTicketActionPermissions(employee, teamId, ticket, db) : null;
}

type Change =
  | { type: "add"; operationId: string; attachments: TicketInput["attachments"] }
  | { type: "delete"; attachmentId: string };

export async function changeTicketAttachments(
  employee: EmployeeIdentity, teamId: string, ticketId: string, change: Change,
) {
  const operation = change.type === "add"
    ? await identifyOperation(change.operationId, { type: "add", teamId, ticketId, attachments: change.attachments })
    : null;
  return getDb().transaction(async (tx) => {
    if (!await lockTeamRules(tx, employee.companyId, teamId)) return "missing";
    const permissions = await getAttachmentPermissions(employee, teamId, ticketId, tx);
    if (!permissions) return "missing";

    const active = and(eq(ticketAttachments.ticketId, ticketId), isNull(ticketAttachments.deletedAt));
    const root = process.env.TICKET_ATTACHMENT_DIR ?? "";
    if (change.type === "add") {
      if (!operation) throw new Error("添付の操作IDがありません。");
      if (!permissions.canEdit) return "forbidden";
      if (!change.attachments.length) throw new Error("追加するファイルがありません。");
      // 同時に追加されても、先行処理の確定後に有効な件数を数える。
      const previous = await previousOperation(tx, employee.employeeId, change.operationId);
      if (previous) return previous.operationHash === operation.operationHash ? "unchanged" : "reused";

      const [current] = await tx.select({ total: count() }).from(ticketAttachments).where(active);
      if (current.total + change.attachments.length > MAX_ATTACHMENTS) return "conflict";
      if (!isAbsolute(root)) throw new Error("添付資料の保存先が未設定です。");
    } else {
      const target = and(active, eq(ticketAttachments.id, change.attachmentId));
      const [file] = await tx.select({ uploaderId: ticketAttachments.uploadedByEmployeeId })
        .from(ticketAttachments).where(target);
      if (!file) return "missing";
      if (!permissions.canDeleteAttachment(file.uploaderId)) return "forbidden";

      // 一覧とダウンロードの両方から外す。保管ファイル本体は残す。
      const removed = await tx.update(ticketAttachments).set({ deletedAt: sql`clock_timestamp()` })
        .where(target).returning({ id: ticketAttachments.id });
      if (!removed.length) return "missing";
    }

    await tx.update(tickets).set({ updatedAt: sql`clock_timestamp()` }).where(eq(tickets.id, ticketId));
    await tx.insert(ticketEvents).values({
      ticketId,
      actorEmployeeId: employee.employeeId,
      ...operation,
      eventType: change.type === "add" ? "attachment_added" : "attachment_deleted",
      occurredAt: sql`clock_timestamp()`,
    });
    if (change.type === "add") {
      await storeTicketAttachments(tx, root, ticketId, employee.employeeId, change.attachments);
    }
    return "saved";
  });
}
