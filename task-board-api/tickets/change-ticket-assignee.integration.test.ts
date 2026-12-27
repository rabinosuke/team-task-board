import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, expect, vi } from "vitest";
import { readTicketDetail } from "@team-task-board/board-contracts/tickets";
import type { openTestSetupDb } from "@team-task-board/db-client/testing";
import { PATCH } from "../app/api/teams/[teamId]/tickets/[ticketId]/assignee/route";
import { teams, teamMemberships } from "../db/schema/teams";
import { ticketEvents, teamMemberPermissions } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { dbTest } from "../test/board-db-test";
import { changeTicketAssignee } from "./change-ticket-assignee";
import { getTicketDetail } from "./get-ticket-detail";

type SetupDb = Awaited<ReturnType<typeof openTestSetupDb>>;
type Employee = { companyId: string; id: string };

function login(employee: Employee, isCompanyAdmin = false) {
  const viewer = { companyId: employee.companyId, employeeId: employee.id, isCompanyAdmin };
  vi.stubEnv("PLATFORM_API_ORIGIN", "http://platform-api:3000");
  vi.stubGlobal("fetch", async () => Response.json({ viewer }));
  return viewer;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function change(expectedAssigneeEmployeeId: string | null, assigneeEmployeeId: string | null) {
  return { expectedAssigneeEmployeeId, assigneeEmployeeId };
}

function patch(teamId: string, ticketId: string, body: unknown, site = "same-origin", cookie = "sample") {
  const request = new NextRequest(`http://board/api/teams/${teamId}/tickets/${ticketId}/assignee`, {
    method: "PATCH",
    headers: { Cookie: "task_board_employee_session=" + cookie, "sec-fetch-site": site },
    body: JSON.stringify(body),
  });
  return PATCH(request, { params: Promise.resolve({ teamId, ticketId }) });
}

async function addTicket(db: SetupDb, teamId: string, leader: Employee, fields: Partial<typeof tickets.$inferInsert> = {}) {
  const id = randomUUID();
  await db.insert(tickets).values({
    id, teamId, ticketNo: 1, createdByEmployeeId: leader.id, title: "担当確認",
    approvalStatus: "not_required", workStatus: "todo", ...fields,
  });
  return id;
}

dbTest("同時に引き受けても保存・履歴は1件だけ。古い画面には409と最新の詳細を返す", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam } = board;
  const teamId = developmentTeam.id;
  const viewer = login(employeeB);
  await setupDb.insert(teamMemberships).values({ teamId, companyId, employeeId: employeeB.id, role: "member" });
  const id = await addTicket(setupDb, teamId, employeeA);
  const results = await Promise.all([employeeA, employeeB].map(({ id: employeeId }) =>
    changeTicketAssignee({ companyId, employeeId }, teamId, id, change(null, employeeId)),
  ));
  expect(results.sort()).toEqual(["conflict", "saved"]);

  const [saved] = await setupDb.select().from(tickets).where(eq(tickets.id, id));
  const history = await setupDb.select().from(ticketEvents).where(eq(ticketEvents.ticketId, id));
  expect([employeeA.id, employeeB.id]).toContain(saved.assigneeEmployeeId);
  expect(history).toMatchObject([{
    eventType: "claimed", actorEmployeeId: saved.assigneeEmployeeId,
    beforeValues: { assigneeEmployeeId: null }, afterValues: { assigneeEmployeeId: saved.assigneeEmployeeId },
  }]);

  const stale = await patch(teamId, id, change(null, viewer.employeeId));
  expect(stale.status).toBe(409);
  expect(stale.headers.get("Cache-Control")).toBe("no-store");
  const detail = readTicketDetail(await stale.json());
  expect(detail.assigneeEmployeeId).toBe(saved.assigneeEmployeeId);
  expect(detail.events).toHaveLength(1);
});

dbTest("承認済みの完了チケットを割り振り、引き継ぎ、解除しても完了日時・公開範囲は変わらない", async ({ setupDb, board }) => {
  const { employeeA, employeeB, developmentTeam, companyId } = board;
  const teamId = developmentTeam.id;
  login(employeeA);
  await setupDb.insert(teamMemberships).values({ teamId, companyId, employeeId: employeeB.id, role: "member" });
  const completedAt = new Date();
  const id = await addTicket(setupDb, teamId, employeeA, { workStatus: "done", completedAt, approvalStatus: "approved" });
  await setupDb.insert(ticketEvents).values([
    { ticketId: id, actorEmployeeId: employeeB.id, eventType: "returned", reason: "非公開" },
    { ticketId: id, actorEmployeeId: employeeA.id, eventType: "approved", beforeValues: { assigneeName: "非公開" } },
  ]);
  const changes = [change(null, employeeB.id), change(employeeB.id, employeeA.id), change(employeeA.id, null)];
  for (const body of changes) {
    const result = await patch(teamId, id, body);
    expect(result.status).toBe(200);
    const detail = readTicketDetail(await result.json());
    expect(detail.assigneeEmployeeId).toBe(body.assigneeEmployeeId);
    expect(JSON.stringify(detail)).not.toContain("非公開");
  }
  const detail = await getTicketDetail({ companyId, employeeId: employeeA.id }, teamId, id);
  expect(detail?.events).toMatchObject([
    { eventType: "approved" },
    { eventType: "assigned", beforeAssigneeName: null, afterAssigneeName: employeeB.fullName },
    { eventType: "reassigned", beforeAssigneeName: employeeB.fullName, afterAssigneeName: employeeA.fullName },
    { eventType: "unassigned", beforeAssigneeName: employeeA.fullName, afterAssigneeName: null },
  ]);
  const [saved] = await setupDb.select().from(tickets).where(eq(tickets.id, id));
  expect(saved).toMatchObject({ workStatus: "done", completedAt, assigneeEmployeeId: null });
});

dbTest("会社管理者もチームの一般メンバーなら割り振り・引き継ぎ・解除は不可。自身の引き受けは可能", async ({ setupDb, board }) => {
  const { employeeA, employeeB, developmentTeam, companyId } = board;
  const teamId = developmentTeam.id;
  const viewer = login(employeeB, true);
  await setupDb.insert(teamMemberships).values({ teamId, companyId, employeeId: employeeB.id, role: "member" });
  const id = await addTicket(setupDb, teamId, employeeA);
  expect((await getTicketDetail(viewer, teamId, id))?.assignment).toEqual({
    canClaim: true, canAssign: false, canUnassign: false, canReassign: false, options: [],
  });
  expect((await patch(teamId, id, change(null, employeeA.id))).status).toBe(403);
  expect((await patch(teamId, id, change(null, employeeB.id))).status).toBe(200);
  expect((await patch(teamId, id, change(employeeB.id, employeeA.id))).status).toBe(403);
  expect((await patch(teamId, id, change(employeeB.id, null))).status).toBe(403);
});

dbTest("引き継ぎ範囲3種と個別権限を保存時に再確認し、起票権限とは分ける", async ({ setupDb, board }) => {
  const { employeeA, employeeB, companyId } = board;
  const viewer = login(employeeB);
  for (const scope of ["leaders", "selected_members", "all_members"] as const) {
    const teamId = randomUUID();
    await setupDb.insert(teams).values({
      id: teamId, name: scope, companyId, reassignScope: scope, selfAssignEnabled: false,
      creationMode: "selected_direct",
    });
    const member = { teamId, employeeId: employeeB.id };
    await setupDb.insert(teamMemberships).values([
      { teamId, companyId, employeeId: employeeA.id, role: "leader" },
      { ...member, companyId, role: "member" },
    ]);
    const id = await addTicket(setupDb, teamId, employeeA);
    await setupDb.insert(teamMemberPermissions).values({ ...member, permissionCode: "assign" });
    expect((await getTicketDetail(viewer, teamId, id))?.assignment).toMatchObject({
      canAssign: true, canClaim: false, options: [{ employeeId: employeeA.id }],
    });
    expect((await patch(teamId, id, change(null, employeeB.id))).status).toBe(403);
    expect((await patch(teamId, id, change(null, employeeA.id))).status).toBe(200);

    const transfer = change(employeeA.id, employeeB.id);
    if (scope !== "all_members") {
      expect((await patch(teamId, id, transfer)).status).toBe(403);
      await setupDb.insert(teamMemberPermissions).values({ ...member, permissionCode: "reassign" });
    }
    const allowed = scope !== "leaders";
    expect((await getTicketDetail(viewer, teamId, id))?.assignment.canReassign).toBe(allowed);
    expect((await patch(teamId, id, transfer)).status).toBe(allowed ? 200 : 403);
    const remove = change(allowed ? employeeB.id : employeeA.id, null);
    expect((await patch(teamId, id, remove)).status).toBe(403);
    await setupDb.insert(teamMemberPermissions).values({ ...member, permissionCode: "unassign" });
    expect((await patch(teamId, id, remove)).status).toBe(200);

    // 画面に割り振りボタンが出ていても、送信時に権限が外れていれば保存しない。
    expect((await getTicketDetail(viewer, teamId, id))?.assignment.canAssign).toBe(true);
    await setupDb.delete(teamMemberPermissions).where(eq(teamMemberPermissions.teamId, teamId));
    expect((await patch(teamId, id, change(null, employeeA.id))).status).toBe(403);
  }
});

dbTest("別チーム・脱退済み・承認待ち・アーカイブ済み・不正な入力を拒否し履歴を残さない", async ({ setupDb, board }) => {
  const { employeeA, employeeB, companyId, developmentTeam, salesTeam } = board;
  const teamId = developmentTeam.id;
  const id = await addTicket(setupDb, teamId, employeeA);
  const body = change(null, employeeA.id);
  const pending = await addTicket(setupDb, teamId, employeeA, { ticketNo: 2, approvalStatus: "pending", workStatus: null });
  const archived = await addTicket(setupDb, teamId, employeeA, { ticketNo: 3, archivedAt: new Date() });
  await setupDb.insert(teamMemberships).values([
    { teamId, companyId, employeeId: employeeB.id, role: "member", leftAt: new Date() },
    { teamId: salesTeam.id, companyId, employeeId: employeeA.id, role: "leader" },
  ]);
  login(employeeB);
  expect((await patch(teamId, id, body)).status).toBe(404);
  login(employeeA);
  expect((await patch(teamId, id, body, "same-origin", "")).status).toBe(401);
  expect((await patch(teamId, id, body, "cross-site")).status).toBe(403);
  expect((await patch(teamId, "bad", body)).status).toBe(404);
  expect((await patch(salesTeam.id, id, body)).status).toBe(404);
  expect((await patch(teamId, pending, body)).status).toBe(404);
  expect((await patch(teamId, archived, body)).status).toBe(403);
  expect((await patch(teamId, id, {})).status).toBe(400);
  expect((await patch(teamId, id, change(null, employeeB.id))).status).toBe(400);
  expect((await patch(teamId, id, change(null, randomUUID()))).status).toBe(400);
  expect(await setupDb.select().from(ticketEvents).where(eq(ticketEvents.ticketId, id))).toEqual([]);
});
