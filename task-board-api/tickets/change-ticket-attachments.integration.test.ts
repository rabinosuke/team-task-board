import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect, vi } from "vitest";
import { readTicketDetail } from "@team-task-board/board-contracts/tickets";
import { POST } from "../app/api/teams/[teamId]/tickets/[ticketId]/attachments/route";
import { DELETE } from "../app/api/teams/[teamId]/tickets/[ticketId]/attachments/[attachmentId]/route";
import { teams, teamMemberships } from "../db/schema/teams";
import { ticketAttachments, teamMemberPermissions } from "../db/schema/ticket-creation";
import { dbTest } from "../test/board-db-test";
import { addTicket, login } from "../test/ticket-change-test";
import { getTicketDetail } from "./get-ticket-detail";
import { getTicketAttachment } from "./get-ticket-attachment";
import { listTicketsForBoard } from "./list-tickets-for-board";
import { changeTicketAttachments } from "./change-ticket-attachments";

const headers = { Cookie: "task_board_employee_session=sample", "sec-fetch-site": "same-origin" };
const file = (name = "資料.txt") => new File(["資料の内容"], name);
const path = (teamId: string, ticketId: string) => `http://board/api/teams/${teamId}/tickets/${ticketId}/attachments`;

async function add(teamId: string, ticketId: string, files: File[] = [file()], key: string = randomUUID()) {
  const body = new FormData();
  for (const input of files) body.append("attachments", input);
  const request = new NextRequest(path(teamId, ticketId), { headers: { ...headers, "Idempotency-Key": key }, method: "POST", body });
  const response = await POST(request, { params: Promise.resolve({ teamId, ticketId }) });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response;
}

async function remove(teamId: string, ticketId: string, attachmentId: string) {
  const request = new NextRequest(path(teamId, ticketId) + "/" + attachmentId, { headers, method: "DELETE" });
  const response = await DELETE(request, { params: Promise.resolve({ teamId, ticketId, attachmentId }) });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response;
}

dbTest("追加・論理削除を詳細・履歴・クリップ・ダウンロードに反映し、ファイル本体は保持する", async ({ board, setupDb, folder }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  const viewer = login(employeeA);
  const ticketId = await addTicket(setupDb, teamId, employeeA, { approvalStatus: "approved" });
  const result = await add(teamId, ticketId);
  expect(result.status).toBe(200);
  const ticket = readTicketDetail(await result.json());
  const [attached] = ticket.attachments;
  expect(attached).toMatchObject({ canDelete: true, uploaderName: employeeA.fullName, fileName: "資料.txt" });
  expect(attached).not.toHaveProperty("storageKey");
  expect(attached).not.toHaveProperty("uploadedByEmployeeId");
  expect((await listTicketsForBoard(viewer, teamId))[0].hasAttachments).toBe(true);
  expect((await getTicketAttachment(viewer, teamId, ticketId, attached.id))?.bytes.toString()).toBe("資料の内容");

  const other = await addTicket(setupDb, teamId, employeeA, { ticketNo: 2 });
  expect((await remove(teamId, other, attached.id)).status).toBe(404);
  const both = await Promise.all([remove(teamId, ticketId, attached.id), remove(teamId, ticketId, attached.id)]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 404]);
  const updated = readTicketDetail(await both.find((r) => r.ok)!.json());
  expect(updated.attachments).toEqual([]);
  expect(updated.events.map((event) => event.eventType)).toEqual(["attachment_added", "attachment_deleted"]);
  expect((await listTicketsForBoard(viewer, teamId)).find((t) => t.id === ticketId)?.hasAttachments).toBe(false);
  expect(await getTicketAttachment(viewer, teamId, ticketId, attached.id)).toBeNull();
  const [row] = await setupDb.select().from(ticketAttachments).where(eq(ticketAttachments.id, attached.id));
  expect(row.deletedAt).toBeInstanceOf(Date);
  expect(await readdir(folder)).toEqual([row.storageKey]);
});

dbTest("編集者本人・他人の添付、編集権限の解除、個別の削除権限を区別する", async ({ board, setupDb, folder }) => {
  expect(await readdir(folder)).toEqual([]);
  const { companyId, employeeA, employeeB } = board;
  const teamId = randomUUID();
  const member = { companyId, teamId, employeeId: employeeB.id };
  await setupDb.insert(teams).values({ id: teamId, companyId, name: "添付", editScope: "selected_members" });
  await setupDb.insert(teamMemberships).values([
    { ...member, role: "member" }, { ...member, role: "leader", employeeId: employeeA.id },
  ]);
  const ticketId = await addTicket(setupDb, teamId, employeeA);
  login(employeeA);
  const leaderFile = readTicketDetail(await (await add(teamId, ticketId)).json()).attachments[0];
  const viewer = login(employeeB);
  expect((await add(teamId, ticketId)).status).toBe(403);
  const grant = { teamId, employeeId: employeeB.id };
  await setupDb.insert(teamMemberPermissions).values({ ...grant, permissionCode: "edit" });
  const updated = readTicketDetail(await (await add(teamId, ticketId, [file("自分.txt"), file("予備.txt")])).json());
  const mine = updated.attachments.find((a) => a.fileName === "自分.txt")!;
  const extra = updated.attachments.find((a) => a.fileName === "予備.txt")!;
  expect(updated.attachments.find((a) => a.id === leaderFile.id)?.canDelete).toBe(false);
  expect(mine.canDelete).toBe(true);
  expect((await remove(teamId, ticketId, leaderFile.id)).status).toBe(403);
  expect((await remove(teamId, ticketId, extra.id)).status).toBe(200);

  await setupDb.delete(teamMemberPermissions).where(eq(teamMemberPermissions.teamId, teamId));
  expect((await remove(teamId, ticketId, mine.id)).status).toBe(403);
  await setupDb.insert(teamMemberPermissions).values({ ...grant, permissionCode: "delete_attachment" });
  const current = await getTicketDetail(viewer, teamId, ticketId);
  expect(current?.canEdit).toBe(false);
  expect(current?.attachments.every((a) => a.canDelete)).toBe(true);
  expect((await add(teamId, ticketId)).status).toBe(403);
  expect((await remove(teamId, ticketId, leaderFile.id)).status).toBe(200);
  login(employeeA);
  expect((await remove(teamId, ticketId, mine.id)).status).toBe(200);
});

dbTest("同時追加でも有効な5件まで。競合時は最新情報を返し、削除後は再び追加できる", async ({ board, setupDb, folder }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  login(employeeA);
  const ticketId = await addTicket(setupDb, teamId, employeeA, { workStatus: "done", completedAt: new Date() });
  const initial = await add(teamId, ticketId, Array.from({ length: 4 }, () => file()));
  expect(initial.status).toBe(200);
  const results = await Promise.all([add(teamId, ticketId), add(teamId, ticketId)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const ticket = readTicketDetail(await results.find((r) => r.status === 409)!.json());
  expect(ticket.attachments).toHaveLength(5);
  expect(ticket.events).toHaveLength(2);
  expect(await readdir(folder)).toHaveLength(5);
  expect((await remove(teamId, ticketId, ticket.attachments[0].id)).status).toBe(200);
  expect((await add(teamId, ticketId, [file(), file()])).status).toBe(409);
  expect((await add(teamId, ticketId)).status).toBe(200);
});

dbTest("未所属・別チーム・未承認・アーカイブ済みの添付を変更できない", async ({ board, setupDb, folder }) => {
  const { employeeA, employeeB, companyId, developmentTeam: { id: teamId }, salesTeam } = board;
  login(employeeA);
  await setupDb.insert(teamMemberships).values({ companyId, teamId: salesTeam.id, employeeId: employeeA.id, role: "leader" });
  const pending = await addTicket(setupDb, teamId, employeeA, { approvalStatus: "pending", workStatus: null });
  const archived = await addTicket(setupDb, teamId, employeeA, { archivedAt: new Date(), ticketNo: 2 });
  const active = await addTicket(setupDb, teamId, employeeA, { ticketNo: 3 });
  const attachmentId = randomUUID();
  await setupDb.insert(ticketAttachments).values({
    id: attachmentId, ticketId: archived, uploadedByEmployeeId: employeeA.id,
    fileName: "保存済み.txt", mediaType: "text/plain", sizeBytes: 0, storageKey: randomUUID(),
  });
  expect((await add(teamId, pending)).status).toBe(404);
  expect((await add(salesTeam.id, active)).status).toBe(404);
  expect((await add(teamId, archived)).status).toBe(403);
  expect((await remove(teamId, archived, attachmentId)).status).toBe(403);
  login(employeeB);
  expect((await add(teamId, active)).status).toBe(404);
  expect((await remove(teamId, archived, attachmentId)).status).toBe(404);
  expect(await readdir(folder)).toEqual([]);
});

dbTest("ファイル未選択・形式違い・保存失敗では添付・履歴・一時ファイルを残さない", async ({ board, setupDb, folder }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  const viewer = login(employeeA);
  const ticketId = await addTicket(setupDb, teamId, employeeA);
  expect((await add(teamId, ticketId, [])).status).toBe(400);
  expect((await add(teamId, ticketId, [file(), file("偽装.pdf")])).status).toBe(400);
  const second = file();
  vi.spyOn(second, "arrayBuffer").mockRejectedValueOnce(new Error("読み取り失敗"));
  await expect(changeTicketAttachments(viewer, teamId, ticketId, {
    type: "add", operationId: randomUUID(), attachments: [file(), second].map((f) => ({ file: f, mediaType: "text/plain" })),
  })).rejects.toThrow("読み取り失敗");
  expect(await readdir(folder)).toEqual([]);
  expect(await getTicketDetail(viewer, teamId, ticketId)).toMatchObject({ attachments: [], events: [] });
});

dbTest("添付追加の再送はファイルと履歴を二重に登録しない", async ({ setupDb, board, folder }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  const viewer = login(employeeA);
  const id = await addTicket(setupDb, teamId, employeeA);
  const key = randomUUID();
  const send = () => add(teamId, id, [file()], key);
  const results = await Promise.all([send(), send()]);
  expect(results.map(r => r.status)).toEqual([200, 200]);
  const replay = await send();
  expect(replay.status).toBe(200);
  expect(replay.headers.get("Idempotency-Replayed")).toBe("true");
  expect((await add(teamId, id, [file("変更.txt")], key)).status).toBe(409);
  expect((await add(teamId, id, [file()], "invalid")).status).toBe(400);
  const detail = await getTicketDetail(viewer, teamId, id);
  expect(detail?.attachments).toHaveLength(1);
  expect(detail?.events).toHaveLength(1);
  expect(await readdir(folder)).toHaveLength(1);
});
