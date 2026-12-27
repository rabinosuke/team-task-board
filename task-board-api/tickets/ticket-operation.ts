import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { TicketPermissions } from "@team-task-board/board-contracts/tickets";
import type { getDb } from "@team-task-board/db-client";
import { ticketEvents } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import type { TicketInput } from "./validate-ticket";

export const invalidOperation = "操作IDが正しくありません。画面を更新してください。";
export const reusedOperation = "送信済みの操作IDです。最新の内容を確認してください。";

type Operation =
  | { type: TicketPermissions["mode"]; teamId: string; input: TicketInput }
  | { type: "add"; teamId: string; ticketId: string; attachments: TicketInput["attachments"] };

// DBのロックを取る前に、検査・正規化済みの値とファイルの内容を比較用にまとめる。
export async function identifyOperation(operationId: string, operation: Operation) {
  const values = operation.type === "add"
    ? [operation.ticketId.toLowerCase()]
    : [operation.input.title, operation.input.description, operation.input.dueOn,
       operation.input.assigneeEmployeeId?.toLowerCase() ?? null];
  const attachments = operation.type === "add" ? operation.attachments : operation.input.attachments;
  const files = [];
  for (const { file, mediaType } of attachments) {
    const digest = createHash("sha256");
    const reader = file.stream().getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        digest.update(value);
      }
    } finally {
      reader.releaseLock();
    }
    files.push([file.name, mediaType, file.size, digest.digest("hex")]);
  }
  const data = JSON.stringify([operation.type, operation.teamId.toLowerCase(), values, files]);
  return { operationId, operationHash: createHash("sha256").update(data).digest("hex") };
}

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

// チームまたはチケットのロック後、登録済みの操作を確認する。
// 異なる対象への同一キーの同時使用も、社員と操作IDの組み合わせで直列化する。
export async function previousOperation(tx: Transaction, employeeId: string, id: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${employeeId.toLowerCase()}), hashtext(${id.toLowerCase()}))`);
  const [event] = await tx.select({
    operationHash: ticketEvents.operationHash,
    ticketId: tickets.id,
    ticketNo: tickets.ticketNo,
  }).from(ticketEvents)
    .innerJoin(tickets, eq(tickets.id, ticketEvents.ticketId))
    .where(and(eq(ticketEvents.actorEmployeeId, employeeId), eq(ticketEvents.operationId, id)));
  return event;
}
