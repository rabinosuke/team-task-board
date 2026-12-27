import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { and, eq } from "drizzle-orm";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import { isUuid } from "@team-task-board/validation";
import { teamMemberships } from "../db/schema/teams";
import { ticketAttachments } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { activeTicketAttachment, ticketQueryConditions } from "./ticket-query-conditions";

// パネルを開いた後に所属や添付が変わるので、ダウンロード時にも閲覧条件を確認する。
export async function getTicketAttachment(
  employee: EmployeeIdentity,
  teamId: string,
  ticketId: string,
  attachmentId: string,
) {
  if (!isUuid(teamId) || !isUuid(ticketId) || !isUuid(attachmentId)) return null;

  const conditions = ticketQueryConditions(employee, teamId);
  const [file] = await getDb()
    .select({
      storageKey: ticketAttachments.storageKey,
      fileName: ticketAttachments.fileName,
      sizeBytes: ticketAttachments.sizeBytes,
    })
    .from(tickets)
    .innerJoin(teamMemberships, conditions.membership)
    .innerJoin(ticketAttachments, activeTicketAttachment)
    .where(and(conditions.visible, eq(tickets.id, ticketId), eq(ticketAttachments.id, attachmentId)))
    .limit(1);

  return file ? readAttachmentFile(file) : null;
}

// 申請用と公開用は別々の閲覧条件で取得し、ファイルの読み出しだけを共用する。
export async function readAttachmentFile(file: { storageKey: string; fileName: string; sizeBytes: number }) {

  // パスには起票時に生成したUUIDだけを使用する。元のファイル名やURLは使わない。
  const root = process.env.TICKET_ATTACHMENT_DIR ?? "";
  if (!isAbsolute(root) || !isUuid(file.storageKey)) {
    throw new Error("添付資料の保存先が正しくありません。");
  }

  const handle = await open(join(root, file.storageKey), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== file.sizeBytes) {
      throw new Error("添付資料のサイズまたは形式が一致しません。");
    }
    return { fileName: file.fileName, bytes: await handle.readFile() };
  } finally {
    await handle.close();
  }
}
