import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect } from "vitest";
import { readArchivedTickets, readTicketDetail } from "@team-task-board/board-contracts/tickets";
import { PATCH } from "../app/api/teams/[teamId]/tickets/[ticketId]/archive/route";
import { GET } from "../app/api/teams/[teamId]/tickets/archived/route";
import { teamMemberships } from "../db/schema/teams";
import { teamMemberPermissions, ticketAttachments } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { dbTest } from "../test/board-db-test";
import { addTicket, login, patchRequest } from "../test/ticket-change-test";
import { getTicketDetail } from "./get-ticket-detail";
import { listArchivedTickets } from "./list-archived-tickets";
import { listCompletedTickets } from "./list-completed-tickets";
import { listTicketsForBoard } from "./list-tickets-for-board";

const archive = { action: "archive", expectedArchivedAt: null };
const restore = (date: string | null) => ({ action: "restore", expectedArchivedAt: date });

async function patch(teamId: string, ticketId: string, data: unknown = archive) {
  const request = patchRequest(teamId, ticketId + "/archive", data);
  const response = await PATCH(request, { params: Promise.resolve({ teamId, ticketId }) });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response;
}

async function list(teamId: string) {
  const request = new NextRequest(`http://board/api/teams/${teamId}/tickets/archived`, {
    headers: { Cookie: "task_board_employee_session=sample" },
  });
  const response = await GET(request, { params: Promise.resolve({ teamId }) });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response;
}

dbTest("リーダーは作業中のチケットをアーカイブ・解除でき、内容・添付・担当と履歴を維持する", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  const viewer = login(employeeA);
  const fields = { workStatus: "in_progress", assigneeEmployeeId: employeeA.id, description: "説明", dueOn: "2027-01-08" } as const;
  const id = await addTicket(setupDb, teamId, employeeA, fields);
  await setupDb.insert(ticketAttachments).values({
    ticketId: id, uploadedByEmployeeId: employeeA.id, storageKey: randomUUID(),
    fileName: "資料.txt", mediaType: "text/plain", sizeBytes: 1,
  });
  expect(readArchivedTickets(await (await list(teamId)).json()).tickets).toEqual([]);
  const result = await patch(teamId, id);
  expect(result.status).toBe(200);
  const stored = readTicketDetail(await result.json());
  expect(stored).toMatchObject({
    id, workStatus: "in_progress", canArchive: true, canEdit: false, canChangeStatus: false,
    archivedAt: expect.any(String), assigneeEmployeeId: employeeA.id, description: "説明", dueDate: fields.dueOn,
    attachments: [{ fileName: "資料.txt", canDelete: false }],
    events: [{ eventType: "archived", actorName: employeeA.fullName, occurredAt: stored.archivedAt }],
  });
  expect(await listTicketsForBoard(viewer, teamId)).toEqual([]);
  expect(await listArchivedTickets(viewer, teamId)).toMatchObject([{ id, archivedAt: stored.archivedAt }]);

  const response = await patch(teamId, id, restore(stored.archivedAt));
  expect(response.status).toBe(200);
  const restored = readTicketDetail(await response.json());
  expect(restored).toMatchObject({
    id, archivedAt: null, canEdit: true, canArchive: true, canChangeStatus: true,
    attachments: [{ fileName: "資料.txt", canDelete: true }],
  });
  expect(restored.events.map((e) => e.eventType)).toEqual(["archived", "unarchived"]);
  expect(restored.events[1]).toMatchObject({ actorName: employeeA.fullName, occurredAt: expect.any(String) });
  expect(await listArchivedTickets(viewer, teamId)).toEqual([]);
  expect(await listTicketsForBoard(viewer, teamId)).toMatchObject([{
    id, workStatus: "in_progress", assigneeEmployeeId: employeeA.id, hasAttachments: true,
  }]);
});

dbTest("全員が閲覧できる。担当者・会社管理者にも操作の個別許可が必要で、取り消しは即時に反映する", async ({ setupDb, board }) => {
  const { employeeA, employeeB, companyId, developmentTeam: { id: teamId } } = board;
  const member = { teamId, employeeId: employeeB.id };
  await setupDb.insert(teamMemberships).values({ ...member, companyId, role: "member" });
  const id = await addTicket(setupDb, teamId, employeeA, { assigneeEmployeeId: employeeB.id });
  const viewer = login(employeeB, true);
  expect((await getTicketDetail(viewer, teamId, id))?.canArchive).toBe(false);
  expect((await patch(teamId, id)).status).toBe(403);
  await setupDb.insert(teamMemberPermissions).values({ ...member, permissionCode: "archive" });
  const stored = readTicketDetail(await (await patch(teamId, id)).json());
  expect(stored.canArchive).toBe(true);
  expect(stored.events[0].actorName).toBe(employeeB.fullName);

  await setupDb.delete(teamMemberPermissions).where(eq(teamMemberPermissions.teamId, teamId));
  const response = await list(teamId);
  expect(response.status).toBe(200);
  expect(readArchivedTickets(await response.json())).toMatchObject({
    team: { teamId, role: "member", viewerEmployeeId: employeeB.id }, tickets: [{ id }],
  });
  expect((await patch(teamId, id, restore(stored.archivedAt))).status).toBe(403);
  await setupDb.insert(teamMemberPermissions).values({ ...member, permissionCode: "archive" });
  expect((await patch(teamId, id, restore(stored.archivedAt))).status).toBe(200);
});

dbTest("解除で完了日時を更新しない。14日経過後は完了済み一覧だけに戻る", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  const viewer = login(employeeA);
  await setupDb.insert(tickets).values([1, 2].map((ticketNo) => ({
    teamId, ticketNo, createdByEmployeeId: employeeA.id, title: "完了", workStatus: "done" as const,
    approvalStatus: "approved" as const,
    completedAt: ticketNo === 1 ? sql`now() - interval '14 days'` : sql`now() - interval '1 day'`,
  })));
  const initial = await listCompletedTickets(viewer, teamId);
  for (const { id } of initial) {
    const stored = readTicketDetail(await (await patch(teamId, id)).json());
    expect((await listCompletedTickets(viewer, teamId)).find((t) => t.id === id)?.archivedAt).toBe(stored.archivedAt);
    expect((await patch(teamId, id, restore(stored.archivedAt))).status).toBe(200);
  }
  expect(await listCompletedTickets(viewer, teamId)).toEqual(initial);
  expect(await listTicketsForBoard(viewer, teamId)).toMatchObject([{ id: initial[0].id, workStatus: "done" }]);
});

dbTest("二重送信・再アーカイブ前の古い解除は409で最新の詳細を返し、履歴を増やさない", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  login(employeeA);
  const id = await addTicket(setupDb, teamId, employeeA);
  const both = await Promise.all([patch(teamId, id), patch(teamId, id)]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  const stored = readTicketDetail(await both.find((r) => r.status === 409)!.json());
  expect(stored.events).toHaveLength(1);
  const old = restore(stored.archivedAt);
  const concurrent = await Promise.all([patch(teamId, id, old), patch(teamId, id, old)]);
  expect(concurrent.map((r) => r.status).sort()).toEqual([200, 409]);
  const again = readTicketDetail(await (await patch(teamId, id)).json());
  const rejected = await patch(teamId, id, old);
  expect(rejected.status).toBe(409);
  expect(readTicketDetail(await rejected.json())).toEqual(again);
  expect(again.events).toHaveLength(3);
});

dbTest("一覧は所属チームの公開済みだけを日時・番号の降順で返し、別チーム・未承認・脱退済みは操作不可", async ({ setupDb, board }) => {
  const { employeeA, employeeB, companyId, salesTeam, developmentTeam: { id: teamId } } = board;
  const viewer = login(employeeA);
  const archivedAt = new Date("2026-01-01T00:00:00Z");
  await setupDb.insert(teamMemberships).values([
    { teamId: salesTeam.id, companyId, employeeId: employeeA.id, role: "leader" },
    { teamId, companyId, employeeId: employeeB.id, role: "leader", leftAt: new Date() },
  ]);
  const other = await addTicket(setupDb, salesTeam.id, employeeA, { archivedAt });
  const pending = await addTicket(setupDb, teamId, employeeA, { archivedAt, approvalStatus: "pending", workStatus: null });
  await addTicket(setupDb, teamId, employeeA, { archivedAt, ticketNo: 2, description: "非公開項目" });
  await addTicket(setupDb, teamId, employeeA, { archivedAt: new Date("2026-02-01T00:00:00Z"), ticketNo: 3 });
  await addTicket(setupDb, teamId, employeeA, { archivedAt, ticketNo: 4, approvalStatus: "approved" });
  const rows = await listArchivedTickets(viewer, teamId);
  expect(rows.map((t) => t.ticketNo)).toEqual([3, 4, 2]);
  expect(rows[2]).not.toHaveProperty("description");
  expect(await listArchivedTickets({ ...viewer, companyId: randomUUID() }, teamId)).toEqual([]);
  for (const id of [other, pending]) {
    expect((await patch(teamId, id, restore(archivedAt.toISOString()))).status).toBe(404);
  }
  login(employeeB);
  expect((await list(teamId)).status).toBe(404);
  expect((await patch(teamId, rows[0].id, restore(rows[0].archivedAt))).status).toBe(404);
});
