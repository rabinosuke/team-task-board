import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { expect } from "vitest";
import { readTicketDetail, type WorkStatus } from "@team-task-board/board-contracts/tickets";
import { PATCH } from "../app/api/teams/[teamId]/tickets/[ticketId]/status/route";
import { teamMemberships } from "../db/schema/teams";
import { ticketEvents, teamMemberPermissions } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { dbTest } from "../test/board-db-test";
import { addTicket, login, patchRequest } from "../test/ticket-change-test";
import { changeTicketAssignee } from "./change-ticket-assignee";
import { getTicketDetail } from "./get-ticket-detail";
import { listCompletedTickets } from "./list-completed-tickets";
import { listTicketsForBoard } from "./list-tickets-for-board";

function change(expectedWorkStatus: WorkStatus, workStatus: WorkStatus, expectedAssigneeEmployeeId: string | null = null) {
  return { expectedWorkStatus, expectedAssigneeEmployeeId, workStatus };
}

function patch(teamId: string, ticketId: string, data: unknown, site?: string, cookie?: string) {
  const request = patchRequest(teamId, ticketId + "/status", data, site, cookie);
  return PATCH(request, { params: Promise.resolve({ teamId, ticketId }) });
}

dbTest("現在の担当者は全方向に移動できる。担当・期限を保ち完了日時を設定・解除し、履歴を残す", async ({ setupDb, board }) => {
  const { employeeA, employeeB, companyId, developmentTeam: { id: teamId } } = board;
  await setupDb.insert(teamMemberships).values({ teamId, companyId, employeeId: employeeB.id, role: "member" });
  const viewer = login(employeeB);
  const id = await addTicket(setupDb, teamId, employeeA, {
    assigneeEmployeeId: employeeB.id, dueOn: "2027-01-15", description: "元の説明",
  });
  const path = ["todo", "done", "in_progress", "todo", "in_progress", "done", "todo"] as const;
  for (let i = 1; i < path.length; i++) {
    const before = path[i - 1];
    const after = path[i];
    const result = await patch(teamId, id, change(before, after, employeeB.id));
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    const ticket = readTicketDetail(await result.json());
    expect(ticket).toMatchObject({
      canChangeStatus: true, workStatus: after, assigneeEmployeeId: employeeB.id,
      description: "元の説明", dueDate: "2027-01-15",
    });
    expect(ticket.events).toHaveLength(i);
    expect(ticket.events.at(-1)).toEqual({
      eventType: "status_changed", actorName: employeeB.fullName, occurredAt: expect.any(String),
      beforeWorkStatus: before, afterWorkStatus: after,
    });
    const [saved] = await setupDb.select().from(tickets).where(eq(tickets.id, id));
    expect(saved.completedAt).toEqual(after === "done" ? expect.any(Date) : null);
    expect(await listTicketsForBoard(viewer, teamId)).toMatchObject([{ id, workStatus: after, canChangeStatus: true }]);
  }
});

dbTest("完了から14日経過後も詳細から戻せる。再完了時は新しい日時が起点になる", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  const viewer = login(employeeA);
  // ボードの期間判定と同じDB時計を使い、14日の境界を確認する。
  const id = randomUUID();
  await setupDb.insert(tickets).values({
    id, teamId, ticketNo: 1, title: "完了済み", createdByEmployeeId: employeeA.id,
    workStatus: "done", approvalStatus: "approved", completedAt: sql`now() - interval '14 days'`,
  });
  await setupDb.insert(ticketEvents).values([
    { ticketId: id, actorEmployeeId: employeeA.id, eventType: "returned", reason: "非公開" },
    { ticketId: id, actorEmployeeId: employeeA.id, eventType: "approved", beforeValues: { workStatus: "非公開" } },
  ]);
  expect(await listTicketsForBoard(viewer, teamId)).toEqual([]);
  const [original] = await listCompletedTickets(viewer, teamId);
  expect(original.id).toBe(id);
  expect((await getTicketDetail(viewer, teamId, id))?.canChangeStatus).toBe(true);
  expect((await patch(teamId, id, change("done", "todo"))).status).toBe(200);
  expect(await listCompletedTickets(viewer, teamId)).toEqual([]);
  const result = await patch(teamId, id, change("todo", "done"));
  const ticket = readTicketDetail(await result.json());
  expect(ticket.events.map((e) => e.eventType)).toEqual(["approved", "status_changed", "status_changed"]);
  expect(JSON.stringify(ticket)).not.toContain("非公開");
  const [saved] = await setupDb.select({ recent: sql<boolean>`${tickets.completedAt} > now() - interval '1 minute'` })
    .from(tickets).where(eq(tickets.id, id));
  expect(saved.recent).toBe(true);
  const completed = await listCompletedTickets(viewer, teamId);
  expect(completed.map((row) => row.id)).toEqual([id]);
  expect(completed[0].completedAt > original.completedAt).toBe(true);
  expect(await listTicketsForBoard(viewer, teamId)).toMatchObject([{ id, workStatus: "done" }]);
});

dbTest("会社管理者でも他人担当・未割当は不可。個別権限の付与と解除を一覧・詳細・保存に反映する", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam: { id: teamId } } = board;
  const member = { teamId, employeeId: employeeB.id };
  await setupDb.insert(teamMemberships).values({ ...member, companyId, role: "member" });
  const viewer = login(employeeB, true);
  const assigned = await addTicket(setupDb, teamId, employeeA, { assigneeEmployeeId: employeeA.id });
  const free = await addTicket(setupDb, teamId, employeeA, { ticketNo: 2 });
  const move = change("todo", "in_progress", employeeA.id);
  expect((await listTicketsForBoard(viewer, teamId)).map((t) => t.canChangeStatus)).toEqual([false, false]);
  expect((await getTicketDetail(viewer, teamId, assigned))?.canChangeStatus).toBe(false);
  expect((await patch(teamId, assigned, move)).status).toBe(403);
  expect((await patch(teamId, free, change("todo", "done"))).status).toBe(403);
  await setupDb.insert(teamMemberPermissions).values({ ...member, permissionCode: "change_status" });
  expect((await listTicketsForBoard(viewer, teamId)).map((t) => t.canChangeStatus)).toEqual([true, true]);
  expect((await patch(teamId, assigned, move)).status).toBe(200);
  const detail = await getTicketDetail(viewer, teamId, free);
  expect(detail).toMatchObject({ canChangeStatus: true, canEdit: false });
  await setupDb.delete(teamMemberPermissions).where(eq(teamMemberPermissions.teamId, teamId));
  expect((await patch(teamId, free, change("todo", "done"))).status).toBe(403);
  expect((await getTicketDetail(viewer, teamId, free))?.events).toEqual([]);
});

dbTest("同時移動では一度だけ確定し、古い画面には409と最新のステータスを返す", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  login(employeeA);
  const id = await addTicket(setupDb, teamId, employeeA);
  const results = await Promise.all([
    patch(teamId, id, change("todo", "done")), patch(teamId, id, change("todo", "in_progress")),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const [a, b] = await Promise.all(results.map(async (r) => readTicketDetail(await r.json())));
  expect(a).toEqual(b);
  const events = await setupDb.select().from(ticketEvents).where(eq(ticketEvents.ticketId, id));
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    actorEmployeeId: employeeA.id, beforeValues: { workStatus: "todo" }, afterValues: { workStatus: a.workStatus },
  });
});

dbTest("表示後に担当行が変わったらリーダーでも上書きしない", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  const viewer = login(employeeA);
  const id = await addTicket(setupDb, teamId, employeeA);
  await changeTicketAssignee(viewer, teamId, id, { expectedAssigneeEmployeeId: null, assigneeEmployeeId: employeeA.id });
  const result = await patch(teamId, id, change("todo", "done"));
  expect(result.status).toBe(409);
  const ticket = readTicketDetail(await result.json());
  expect(ticket).toMatchObject({ workStatus: "todo", assigneeEmployeeId: employeeA.id });
  expect(ticket.events.map((event) => event.eventType)).toEqual(["claimed"]);
});

dbTest("対象外・権限なし・不正な変更を拒否し、同じ列への移動でも履歴を作らない", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam: { id: teamId }, salesTeam } = board;
  const id = await addTicket(setupDb, teamId, employeeA);
  const pending = await addTicket(setupDb, teamId, employeeA, { ticketNo: 2, approvalStatus: "pending", workStatus: null });
  const archived = await addTicket(setupDb, teamId, employeeA, { ticketNo: 3, archivedAt: new Date() });
  await setupDb.insert(teamMemberships).values([
    { teamId, companyId, employeeId: employeeB.id, role: "member", leftAt: new Date() },
    { teamId: salesTeam.id, companyId, employeeId: employeeA.id, role: "leader" },
  ]);
  const move = change("todo", "done");
  login(employeeB);
  expect((await patch(teamId, id, move)).status).toBe(404);
  const viewer = login(employeeA);
  expect((await patch(teamId, id, move, "same-origin", "")).status).toBe(401);
  expect((await patch(teamId, id, move, "cross-site")).status).toBe(403);
  expect((await patch(teamId, "bad", move)).status).toBe(404);
  expect((await patch(salesTeam.id, id, move)).status).toBe(404);
  expect((await patch(teamId, pending, move)).status).toBe(404);
  expect((await patch(teamId, archived, move)).status).toBe(403);
  expect((await getTicketDetail(viewer, teamId, archived))?.canChangeStatus).toBe(false);
  for (const data of [null, {}, change("todo", "todo"), { ...move, workStatus: "unknown" }, { ...move, assigneeEmployeeId: employeeA.id }]) {
    expect((await patch(teamId, id, data)).status).toBe(400);
  }
  expect(await getTicketDetail(viewer, teamId, id)).toMatchObject({ workStatus: "todo", events: [] });
});

dbTest("脱退した担当者の完了分は再開と同時に未割当にして、解除も履歴に残す", async ({ setupDb, board }) => {
  const { employeeA, employeeB, companyId, developmentTeam: { id: teamId } } = board;
  await setupDb.insert(teamMemberships).values({
    teamId, companyId, employeeId: employeeB.id, role: "member", leftAt: new Date(),
  });
  login(employeeA);
  for (const next of ["todo", "in_progress"] as const) {
    const id = await addTicket(setupDb, teamId, employeeA, {
      ticketNo: next === "todo" ? 1 : 2, workStatus: "done", completedAt: new Date(), assigneeEmployeeId: employeeB.id,
    });
    const update = () => patch(teamId, id, change("done", next, employeeB.id));
    const result = await update();
    expect(result.status).toBe(200);
    expect(readTicketDetail(await result.json())).toMatchObject({
      workStatus: next, assigneeEmployeeId: null, assigneeName: null,
      events: [
        { eventType: "unassigned", beforeAssigneeName: employeeB.fullName, afterAssigneeName: null },
        { eventType: "status_changed", beforeWorkStatus: "done", afterWorkStatus: next },
      ],
    });
    expect((await update()).status).toBe(409);
  }
});
