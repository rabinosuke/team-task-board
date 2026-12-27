import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { readTicketDetail } from "@team-task-board/board-contracts/tickets";
import { PATCH } from "../app/api/teams/[teamId]/tickets/[ticketId]/route";
import { teams, teamMemberships } from "../db/schema/teams";
import { ticketEvents, teamMemberPermissions } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { dbTest } from "../test/board-db-test";
import { addTicket, login, patchRequest } from "../test/ticket-change-test";
import { changeTicketAssignee } from "./change-ticket-assignee";
import { getTicketDetail } from "./get-ticket-detail";
import { listTicketsForBoard } from "./list-tickets-for-board";

const expected = { title: "確認する", description: null, dueDate: null };
const changes = { title: "仕様を確認する", description: "見出し\n本文", dueDate: "2028-02-29" };
const body = { expected, changes };

function patch(teamId: string, ticketId: string, data: unknown = body, site?: string, cookie?: string) {
  const request = patchRequest(teamId, ticketId, data, site, cookie);
  return PATCH(request, { params: Promise.resolve({ teamId, ticketId }) });
}

dbTest("承認後に3項目を一括保存。ボードと履歴を更新し、担当・完了日時・承認前の非公開情報を守る", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  const viewer = login(employeeA);
  const completedAt = new Date();
  const id = await addTicket(setupDb, teamId, employeeA, {
    title: expected.title, approvalStatus: "approved", workStatus: "done", completedAt,
    assigneeEmployeeId: employeeA.id,
  });
  await setupDb.insert(ticketEvents).values([
    { ticketId: id, actorEmployeeId: employeeA.id, eventType: "resubmitted", beforeValues: { title: "非公開" } },
    { ticketId: id, actorEmployeeId: employeeA.id, eventType: "approved", afterValues: { title: "非公開" } },
  ]);
  const result = await patch(teamId, id, { expected, changes: { ...changes, title: "  仕様を確認する " } });
  expect(result.status).toBe(200);
  expect(result.headers.get("Cache-Control")).toBe("no-store");
  const detail = readTicketDetail(await result.json());
  expect(detail).toMatchObject({ ...changes, canEdit: true, workStatus: "done", assigneeEmployeeId: employeeA.id });
  expect(detail.events).toEqual([
    { eventType: "approved", actorName: employeeA.fullName, occurredAt: expect.any(String) },
    { eventType: "edited", actorName: employeeA.fullName, occurredAt: expect.any(String),
      fields: ["title", "description", "dueDate"] },
  ]);
  expect(await listTicketsForBoard(viewer, teamId)).toMatchObject([{ title: changes.title, dueDate: changes.dueDate }]);
  const [saved] = await setupDb.select().from(tickets).where(eq(tickets.id, id));
  expect(saved).toMatchObject({ approvalStatus: "approved", completedAt, ticketNo: 1 });
  const events = await setupDb.select().from(ticketEvents).where(eq(ticketEvents.ticketId, id));
  expect(events.find((e) => e.eventType === "edited")).toMatchObject({
    actorEmployeeId: employeeA.id, beforeValues: expected, afterValues: changes,
  });
});

dbTest("変更なしで履歴を増やさず、説明・期限の削除では変更した項目だけを記録する", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  login(employeeA);
  const id = await addTicket(setupDb, teamId, employeeA, {
    title: changes.title, description: "見出し\r\n本文", dueOn: changes.dueDate,
  });
  const original = { ...changes, description: "見出し\r\n本文" };
  const noop = await patch(teamId, id, { expected: original, changes });
  expect(readTicketDetail(await noop.json()).events).toEqual([]);
  const result = await patch(teamId, id, {
    expected: original, changes: { title: changes.title, description: "  ", dueDate: "" },
  });
  expect(readTicketDetail(await result.json())).toMatchObject({
    description: null, dueDate: null, events: [{ eventType: "edited", fields: ["description", "dueDate"] }],
  });
  const events = await setupDb.select().from(ticketEvents).where(eq(ticketEvents.ticketId, id));
  expect(events).toHaveLength(1);
  expect(events[0].afterValues).toEqual({ description: null, dueDate: null });
});

dbTest("先に担当が変わっても編集でき、同じ本文への同時保存は1件だけ成功して409に最新の詳細を返す", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  const viewer = login(employeeA);
  const id = await addTicket(setupDb, teamId, employeeA, { title: expected.title });
  await changeTicketAssignee(viewer, teamId, id, { expectedAssigneeEmployeeId: null, assigneeEmployeeId: employeeA.id });
  const results = await Promise.all([
    patch(teamId, id),
    patch(teamId, id, { expected, changes: { ...expected, title: "もう一つの編集" } }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const [a, b] = await Promise.all(results.map(async (r) => readTicketDetail(await r.json())));
  expect(a).toEqual(b);
  expect(a.assigneeEmployeeId).toBe(employeeA.id);
  expect(a.events.map((event) => event.eventType)).toEqual(["claimed", "edited"]);
});

dbTest("編集範囲3種・個別許可を再判定。会社管理者や担当者でも権限を失えば保存できない", async ({ setupDb, board }) => {
  const { employeeA, employeeB, companyId } = board;
  const viewer = login(employeeB, true);
  for (const editScope of ["leaders", "selected_members", "all_members"] as const) {
    const teamId = randomUUID();
    const member = { teamId, employeeId: employeeB.id };
    await setupDb.insert(teams).values({
      companyId, id: teamId, name: editScope, editScope, creationMode: "selected_direct",
    });
    await setupDb.insert(teamMemberships).values([
      { companyId, teamId, employeeId: employeeA.id, role: "leader" },
      { companyId, ...member, role: "member" },
    ]);
    const id = await addTicket(setupDb, teamId, employeeA, { title: expected.title, assigneeEmployeeId: employeeB.id });
    expect((await getTicketDetail(viewer, teamId, id))?.canEdit).toBe(editScope === "all_members");
    if (editScope !== "all_members") {
      expect((await patch(teamId, id)).status).toBe(403);
      await setupDb.insert(teamMemberPermissions).values({ ...member, permissionCode: "edit" });
    }
    const allowed = editScope !== "leaders";
    const detail = await getTicketDetail(viewer, teamId, id);
    expect(detail?.canEdit).toBe(allowed);
    expect(detail?.assignment.canReassign).toBe(false);
    expect((await patch(teamId, id)).status).toBe(allowed ? 200 : 403);
    if (editScope === "selected_members") {
      await setupDb.delete(teamMemberPermissions).where(eq(teamMemberPermissions.teamId, teamId));
      expect((await patch(teamId, id, { expected: changes, changes: expected })).status).toBe(403);
    }
  }
});

dbTest("不正な入力や項目の欠落、対象外のチケットを拒否し、内容と履歴を変えない", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam: { id: teamId }, salesTeam } = board;
  const id = await addTicket(setupDb, teamId, employeeA, { title: expected.title });
  const pending = await addTicket(setupDb, teamId, employeeA, { ticketNo: 2, approvalStatus: "pending", workStatus: null });
  const archived = await addTicket(setupDb, teamId, employeeA, { ticketNo: 3, archivedAt: new Date() });
  await setupDb.insert(teamMemberships).values([
    { teamId: salesTeam.id, companyId, employeeId: employeeA.id, role: "leader" },
    { teamId, companyId, employeeId: employeeB.id, role: "member", leftAt: new Date() },
  ]);
  login(employeeB);
  expect((await patch(teamId, id)).status).toBe(404);
  const viewer = login(employeeA);
  expect((await patch(teamId, id, body, "same-origin", "")).status).toBe(401);
  expect((await patch(teamId, id, body, "cross-site")).status).toBe(403);
  expect((await patch(teamId, "invalid")).status).toBe(404);
  expect((await patch(salesTeam.id, id)).status).toBe(404);
  expect((await patch(teamId, pending)).status).toBe(404);
  expect((await patch(teamId, archived)).status).toBe(403);
  for (const invalid of [
    { expected: { ...expected, dueDate: "bad" }, changes },
    null, { changes }, { ...body, workStatus: "done" }, { expected, changes: { title: "項目不足" } },
    ...[{ title: "　 " }, { description: "不正\0" }, { dueDate: "2027-02-29" }, { dueDate: "0000-01-01" },
      { dueDate: 1 }, { assigneeEmployeeId: null }].map((diff) => ({ expected, changes: { ...changes, ...diff } })),
  ]) expect((await patch(teamId, id, invalid)).status).toBe(400);
  expect(await getTicketDetail(viewer, teamId, id)).toMatchObject({ ...expected, events: [] });
});
