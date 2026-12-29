import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { parseMembershipChange, readMembers } from "@team-task-board/board-contracts/members";
import { PERMISSIONS } from "@team-task-board/board-contracts/settings";
import { companies, employees } from "../../platform-api/db/schema/accounts";
import { adminEvents } from "../../platform-api/db/schema/admin-events";
import { GET, PATCH } from "../app/api/teams/[teamId]/members/route";
import { teamMemberships, teams } from "../db/schema/teams";
import { teamMemberPermissions } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { changeRequest } from "../requests/change-request";
import { requestVersion } from "../requests/request-access";
import { dbTest } from "../test/board-db-test";
import { addTicket, login } from "../test/ticket-change-test";
import { changeTicketAssignee } from "../tickets/change-ticket-assignee";
import { createTicket } from "../tickets/create-ticket";
import { changeTeamMembership } from "./change-team-membership";
import { saveTeamSettings } from "./save-team-settings";

function call(teamId: string, input?: unknown, site = "same-origin", cookie = "test") {
  const req = new NextRequest("http://board/api/teams/" + teamId + "/members", {
    method: input === undefined ? "GET" : "PATCH", body: JSON.stringify(input),
    headers: { Cookie: "task_board_employee_session=" + cookie, "sec-fetch-site": site },
  });
  return (input === undefined ? GET : PATCH)(req, { params: Promise.resolve({ teamId }) });
}

function change(expectedViewerEmployeeId: string, employeeId: string, action: "add" | "remove", version = 1) {
  return { expectedViewerEmployeeId, employeeId, action, version };
}

test("操作と本人・対象・版が一致する入力だけを受け付ける", () => {
  const patch = change(randomUUID(), randomUUID(), "add");
  expect(parseMembershipChange(patch)).toEqual(patch);
  for (const bad of [null, { ...patch, version: 0 }, { ...patch, action: "promote" },
    { ...patch, role: "leader" }, { ...patch, expectedViewerEmployeeId: null }, { ...patch, employeeId: "invalid" }]) {
    expect(parseMembershipChange(bad)).toBeNull();
  }
});

dbTest("リーダーだけが自社の候補を追加でき、同時追加では所属・版・履歴は1件だけ増える", async ({ setupDb, board }) => {
  const { employeeA, employeeB, developmentTeam: { id }, salesTeam } = board;
  login(employeeA);
  const add = change(employeeA.id, employeeB.id, "add");
  expect((await call(id, undefined, "same-origin", "")).status).toBe(401);
  expect((await call(salesTeam.id)).status).toBe(404);
  expect((await call(id, add, "cross-site")).status).toBe(403);
  expect((await call(id, { ...add, role: "leader" })).status).toBe(400);
  expect((await call(id, { ...add, employeeId: randomUUID() })).status).toBe(400);
  expect((await call(id, { ...add, expectedViewerEmployeeId: employeeB.id })).status).toBe(403);
  const response = await call(id);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const initial = readMembers(await response.json(), id);
  expect(initial.candidates).toEqual([{ employeeId: employeeB.id, name: employeeB.fullName, returning: false }]);
  expect(() => readMembers({ ...initial, candidates: [...initial.candidates, ...initial.candidates] }, id)).toThrow();
  expect(() => readMembers({ ...initial, candidates: [{ ...initial.candidates[0], employeeId: employeeA.id }] }, id)).toThrow();
  expect(() => readMembers(initial, salesTeam.id)).toThrow();
  const results = await Promise.all([call(id, add), call(id, add)]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const latest = readMembers(await (await call(id)).json(), id);
  expect(latest.version).toBe(2);
  expect(latest.candidates).toEqual([]);
  expect(latest.members.find(m => m.employeeId === employeeB.id)).toMatchObject({ role: "member", permissions: [] });
  expect((await call(id, { ...add, version: 2 })).status).toBe(409);
  expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, id))).toHaveLength(1);
  login(employeeB, true);
  expect((await call(id)).status).toBe(403);
  expect((await call(id, change(employeeB.id, employeeA.id, "remove", 2))).status).toBe(403);
});

dbTest("同名の追加候補を区別し、別会社の社員は表示も追加もしない", async ({ board, setupDb }) => {
  const { companyId, employeeA, employeeB, developmentTeam: { id } } = board;
  const [company] = await setupDb.select().from(companies).where(eq(companies.id, companyId));
  const other = randomUUID(), outside = randomUUID(), duplicate = randomUUID();
  login(employeeA);
  await setupDb.insert(companies).values({
    id: other, companyCode: other, name: "別会社", createdByOperatorId: company.createdByOperatorId,
  });
  try {
    await setupDb.insert(employees).values([
      { ...employeeB, id: duplicate, employeeCode: "B002", email: duplicate + "@example.test" },
      { ...employeeB, id: outside, companyId: other, email: outside + "@example.test" },
    ]);
    const data = readMembers(await (await call(id)).json(), id);
    expect(data.candidates.map(c => c.employeeId).sort()).toEqual([duplicate, employeeB.id].sort());
    expect(new Set(data.candidates.map(c => c.name)).size).toBe(2);
    expect((await call(id, change(employeeA.id, outside, "add"))).status).toBe(400);
    expect(readMembers(await (await call(id)).json(), id).version).toBe(1);
  } finally {
    await setupDb.delete(employees).where(eq(employees.companyId, other));
    await setupDb.delete(companies).where(eq(companies.id, other));
  }
});

dbTest("最終リーダーを保護し、別リーダーがいれば自分を外せる。再加入は一般メンバーになる", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam: { id } } = board;
  login(employeeA);
  const remove = change(employeeA.id, employeeA.id, "remove");
  expect((await call(id, remove)).status).toBe(409);
  await setupDb.insert(teamMemberships).values({ teamId: id, companyId, employeeId: employeeB.id, role: "leader" });
  expect((await call(id, remove)).status).toBe(204);
  expect((await call(id)).status).toBe(404);
  login(employeeB);
  const restored = await call(id, change(employeeB.id, employeeA.id, "add", 2));
  expect(readMembers(await restored.json(), id).members.find(m => m.employeeId === employeeA.id)?.role).toBe("member");
});

dbTest("完了と承認待ちは残し、脱退・再加入でこのチームだけの個別権限を全解除する", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam: { id }, salesTeam } = board;
  const employeeId = employeeB.id;
  await setupDb.insert(teamMemberships).values([id, salesTeam.id].map(teamId => ({
    teamId, companyId, employeeId, role: "member" as const,
  })));
  await setupDb.insert(teamMemberPermissions).values([
    ...PERMISSIONS.map(permissionCode => ({ teamId: id, employeeId, permissionCode })),
    { teamId: salesTeam.id, employeeId, permissionCode: "edit" },
  ]);
  await addTicket(setupDb, id, employeeA, { assigneeEmployeeId: employeeId, workStatus: "done", completedAt: new Date() });
  await addTicket(setupDb, id, employeeB, { ticketNo: 2, workStatus: null, approvalStatus: "pending" });
  const actor = login(employeeA);
  const before = readMembers(await (await call(id)).json(), id);
  expect(before.handoffs).toEqual([]);
  const removed = await call(id, change(employeeA.id, employeeId, "remove"));
  expect(removed.status).toBe(200);
  expect(readMembers(await removed.json(), id).candidates[0].returning).toBe(true);
  const remaining = () => setupDb.select().from(teamMemberPermissions).where(eq(teamMemberPermissions.employeeId, employeeId));
  expect(await remaining()).toEqual([{ teamId: salesTeam.id, employeeId, permissionCode: "edit" }]);
  login(employeeB);
  expect((await call(id)).status).toBe(404);
  // 以前の版で脱退した社員の権限が残っていても復活させない。
  await setupDb.insert(teamMemberPermissions).values({ teamId: id, employeeId, permissionCode: "archive" });
  login(employeeA);
  const rejoined = await call(id, change(employeeA.id, employeeId, "add", 2));
  const latest = readMembers(await rejoined.json(), id);
  expect(latest.version).toBe(3);
  const member = latest.members.find(m => m.employeeId === employeeId);
  expect(member?.permissions).toEqual([]);
  expect(member?.membershipVersion).not.toBe(before.members.find(m => m.employeeId === employeeId)?.membershipVersion);
  expect(await remaining()).toHaveLength(1);
  expect(await saveTeamSettings(actor, id, { version: 1, expectedViewerEmployeeId: employeeA.id, rules: {},
    permissions: [{ employeeId, code: "assign", granted: true }] })).toBe("conflict");
  const rows = await setupDb.select().from(tickets).where(eq(tickets.teamId, id)).orderBy(tickets.ticketNo);
  expect(rows).toMatchObject([{ assigneeEmployeeId: employeeId, workStatus: "done" },
    { approvalStatus: "pending", createdByEmployeeId: employeeId }]);
  const events = await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, id)).orderBy(adminEvents.occurredAt);
  expect(events).toMatchObject([
    { eventType: "member_removed", targetEmployeeId: employeeId, beforeValues: { permissions: [...PERMISSIONS].sort() } },
    { eventType: "member_rejoined", actorEmployeeId: employeeA.id, afterValues: { role: "member", permissions: [] } },
  ]);
  expect(await saveTeamSettings(actor, id, { version: latest.version, expectedViewerEmployeeId: employeeA.id, rules: {},
    permissions: [{ employeeId, code: "assign", granted: true }] })).toBe("saved");
  const updated = readMembers(await (await call(id)).json(), id);
  expect(updated.members.find(m => m.employeeId === employeeId)?.permissions).toEqual(["assign"]);
});

dbTest("アーカイブ中も含む未着手・作業中を表示し、引き継ぎ前の除外では保存しない", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam: { id } } = board;
  await setupDb.insert(teamMemberships).values({ teamId: id, companyId, employeeId: employeeB.id, role: "member" });
  await addTicket(setupDb, id, employeeA, { assigneeEmployeeId: employeeB.id });
  await addTicket(setupDb, id, employeeA, { ticketNo: 2, workStatus: "in_progress", assigneeEmployeeId: employeeB.id, archivedAt: new Date() });
  login(employeeA);
  const current = readMembers(await (await call(id)).json(), id);
  expect(current.handoffs).toMatchObject([{ workStatus: "todo" }, { workStatus: "in_progress", archived: true }]);
  expect(() => readMembers({ ...current, handoffs: [{ ...current.handoffs[0], workStatus: "done" }] }, id)).toThrow();
  expect((await call(id, change(employeeA.id, employeeB.id, "remove"))).status).toBe(409);
  expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, id))).toHaveLength(0);
  expect((await setupDb.select().from(teams).where(eq(teams.id, id)))[0].settingsVersion).toBe(1);
});

for (const action of ["起票", "担当変更", "承認"]) {
  dbTest(action + "の担当指定と除外を同時実行しても、未所属の担当者は生じない", async ({ setupDb, board }) => {
    const { companyId, employeeA, employeeB, developmentTeam: { id } } = board;
    const actor = login(employeeA);
    const employeeId = employeeB.id;
    await setupDb.insert(teamMemberships).values({ teamId: id, companyId, employeeId, role: "member" });
    const assign = async () => {
      if (action === "起票") {
        const result = await createTicket(actor, id, { title: "同時作成", description: null, dueOn: null,
          assigneeEmployeeId: employeeId, attachments: [] }, { mode: "direct", canAssign: true });
        return result.ok ? "saved" : result.status;
      }
      if (action === "担当変更") return changeTicketAssignee(actor, id, ticketId, {
        expectedAssigneeEmployeeId: null, assigneeEmployeeId: employeeId,
      });
      return changeRequest(actor, id, ticketId, { action: "approve", version, assigneeEmployeeId: employeeId });
    };
    const ticketId = await addTicket(setupDb, id, employeeB, action === "承認"
      ? { ticketNo: 9, approvalStatus: "pending", workStatus: null } : { ticketNo: 9 });
    const [{ version }] = await setupDb.select({ version: requestVersion }).from(tickets).where(eq(tickets.id, ticketId));
    const [assigned, removed] = await Promise.all([assign(), changeTeamMembership(actor, id, change(employeeA.id, employeeId, "remove"))]);
    if (removed === "saved") expect(assigned).toBe(action === "起票" ? 400 : action === "担当変更" ? "invalid" : "invalid-assignee");
    else expect([assigned, removed]).toEqual(["saved", "handoff"]);
    const active = await setupDb.select().from(teamMemberships).where(and(eq(teamMemberships.teamId, id),
      eq(teamMemberships.employeeId, employeeId), isNull(teamMemberships.leftAt)));
    const assignedRows = await setupDb.select().from(tickets).where(and(eq(tickets.teamId, id), eq(tickets.assigneeEmployeeId, employeeId)));
    expect(active.length).toBe(assignedRows.length);
  });
}
