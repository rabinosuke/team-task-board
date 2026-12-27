import { randomUUID } from "node:crypto";
import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import type { getDb } from "@team-task-board/db-client";
import { ticketAttachments } from "../db/schema/ticket-creation";
import type { TicketInput } from "./validate-ticket";

// 起票・追加のトランザクションの最後に呼ぶ。保存名には元のファイル名を使わない。
export async function storeTicketAttachments(
  tx: Pick<ReturnType<typeof getDb>, "insert">,
  root: string,
  ticketId: string,
  employeeId: string,
  attachments: TicketInput["attachments"],
) {
  const createdFiles: string[] = [];
  try {
    for (const { file, mediaType } of attachments) {
      const storageKey = randomUUID();
      const path = join(root, storageKey);
      const handle = await open(path, "wx", 0o600);
      createdFiles.push(path);
      try {
        await handle.writeFile(new Uint8Array(await file.arrayBuffer()));
      } finally {
        await handle.close();
      }
      await tx.insert(ticketAttachments).values({
        ticketId,
        uploadedByEmployeeId: employeeId,
        fileName: file.name,
        mediaType,
        sizeBytes: file.size,
        storageKey,
        uploadedAt: sql`clock_timestamp()`,
      });
    }
  } catch (error) {
    // DBのロールバックでは戻らないため、この送信で作ったファイルだけを片付ける。
    const removed = await Promise.allSettled(createdFiles.map((path) => unlink(path)));
    const failed = removed.filter(result => result.status === "rejected").length;
    if (failed) console.error("添付の後片付けに失敗しました。保存先の照合が必要です。", { failed });
    throw error;
  }
}
