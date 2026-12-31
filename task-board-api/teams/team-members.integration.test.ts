import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
import { GET as boardView } from "../app/api/teams/[teamId]/board/route";
import { GET as requestList } from "../app/api/teams/[teamId]/requests/route";
import * as teamLookup from "./list-teams-for-employee";
import { parseMembershipChange, readMembers, type MembershipChange } from "@team-task-board/board-contracts/members";
import { PERMISSIONS } from "@team-task-board/board-contracts/settings";
import { companies, employees } from "../../platform-api/db/schema/accounts";
import { adminEvents } from "../../platform-api/db/schema/admin-events";
import { GET, PATCH } from "../app/api/teams/[teamId]/members/route";
import { teamMemberships, teams } from "../db/schema/teams";
import { teamMemberPermissions } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { changeRequest } from "../requests/change-request";
import { getDb } from "@team-task-board/db-client";
import { requestAccess, requestVersion } from "../requests/request-access";
import { dbTest } from "../test/board-db-test";
import { addTicket, login } from "../test/ticket-change-test";
import { changeTicketAssignee } from "../tickets/change-ticket-assignee";
import { createTicket } from "../tickets/create-ticket";
import { changeTeamMembership } from "./change-team-membership";
import { listActiveAssignees } from "./list-assignee-options";
import { saveTeamSettings } from "./save-team-settings";

function call(teamId: string, input?: unknown, site = "same-origin", cookie = "test") {
  const req = new NextRequest("http://board/api/teams/" + teamId + "/members", {
    method: input === undefined ? "GET" : "PATCH", body: JSON.stringify(input),
    headers: { Cookie: "task_board_employee_session=" + cookie, "sec-fetch-site": site },
  });
  return (input === undefined ? GET : PATCH)(req, { params: Promise.resolve({ teamId }) });
}

function change(expectedViewerEmployeeId: string, employeeId: string, action: MembershipChange["action"], version = 1) {
  return { expectedViewerEmployeeId, employeeId, action, version };
}

test("操作と本人・対象・版が一致する入力だけを受け付ける", () => {
  const patch = change(randomUUID(), randomUUID(), "add");
  for (const action of ["add", "remove", "promote", "demote"]) {
    expect(parseMembershipChange({ ...patch, action })).toEqual({ ...patch, action });
  }
  for (const bad of [null, { ...patch, version: 0 }, { ...patch, action: "toggle" },
    { ...patch, action: "promote", permissions: [] }, { ...patch, action: "demote", role: "member" },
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
    expect((await call(id, change(employeeA.id, outside, "promote"))).status).toBe(409);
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

dbTest("昇格・降格後も加入日時、個別権限、担当、別チームを維持し、役割の変更だけを記録する", async ({ setupDb, board }) => {
  const { companyId, developmentTeam: { id }, salesTeam, employeeA, employeeB } = board;
  const employeeId = employeeB.id;
  await setupDb.insert(teamMemberships).values([id, salesTeam.id].map(teamId => ({
    teamId, companyId, employeeId, role: "member" as const,
  })));
  await setupDb.insert(teamMemberPermissions).values(PERMISSIONS.map(permissionCode => ({ teamId: id, employeeId, permissionCode })));
  await addTicket(setupDb, id, employeeA, { assigneeEmployeeId: employeeId, workStatus: "in_progress" });
  const viewer = login(employeeB);
  const actor = login(employeeA);
  const initial = readMembers(await (await call(id)).json(), id);
  const original = initial.members.find(m => m.employeeId === employeeId);
  expect(original?.permissions).toEqual([...PERMISSIONS].sort());
  const promote = change(employeeA.id, employeeId, "promote");
  const promoted = await call(id, promote);
  expect(promoted.status).toBe(200);
  const leaders = readMembers(await promoted.json(), id);
  expect(leaders.members.find(m => m.employeeId === employeeId)).toEqual({ ...original, role: "leader" });
  expect(leaders.version).toBe(2);
  expect((await requestAccess(getDb(), viewer, id))?.canReview).toBe(true);
  expect((await call(id, promote)).status).toBe(409);
  expect((await call(id, { ...promote, version: 2 })).status).toBe(409);
  expect(await saveTeamSettings(actor, id, { version: 1, expectedViewerEmployeeId: employeeA.id, rules: {},
    permissions: [{ employeeId, code: "edit", granted: false }] })).toBe("conflict");
  const other = await setupDb.select().from(teamMemberships).where(eq(teamMemberships.teamId, salesTeam.id));
  expect(other[0].role).toBe("member");

  const demote = change(employeeA.id, employeeId, "demote", 2);
  const restored = readMembers(await (await call(id, demote)).json(), id);
  expect(restored).toEqual({ ...initial, version: 3 });
  expect((await call(id, { ...demote, version: 3 })).status).toBe(409);
  // 「リーダーのみ」では指定を保持していても、承認と他人の履歴閲覧はできない。
  expect((await requestAccess(getDb(), viewer, id))?.canReview).toBe(false);
  const events = await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, id)).orderBy(adminEvents.occurredAt);
  const audit = { eventType: "member_role_changed", actorEmployeeId: employeeA.id, targetEmployeeId: employeeId };
  expect(events).toMatchObject([
    { ...audit, beforeValues: { role: "member" }, afterValues: { role: "leader" } },
    { ...audit, beforeValues: { role: "leader" }, afterValues: { role: "member" } },
  ]);
  expect(await saveTeamSettings(actor, id, { version: 3, expectedViewerEmployeeId: employeeA.id,
    rules: { approvalScope: "selected_members" }, permissions: [] })).toBe("saved");
  expect((await requestAccess(getDb(), viewer, id))?.canReview).toBe(true);
});

dbTest("最後のリーダーと脱退者の役割は変更できず、拒否した操作で版も履歴も増えない", async ({ setupDb, board }) => {
  const { companyId, developmentTeam: { id }, employeeA, employeeB } = board;
  login(employeeA);
  await setupDb.insert(teamMemberships).values({ teamId: id, companyId, employeeId: employeeB.id,
    role: "leader", leftAt: new Date() });
  const demote = change(employeeA.id, employeeA.id, "demote");
  expect((await call(id, demote)).status).toBe(409);
  expect((await call(id, demote, "cross-site")).status).toBe(403);
  expect((await call(id, { ...demote, expectedViewerEmployeeId: employeeB.id })).status).toBe(403);
  for (const action of ["promote", "demote"] as const) {
    expect((await call(id, change(employeeA.id, employeeB.id, action))).status).toBe(409);
  }
  const state = readMembers(await (await call(id)).json(), id);
  expect(state.version).toBe(1);
  expect(state.members).toMatchObject([{ employeeId: employeeA.id, role: "leader" }]);
  expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, id))).toHaveLength(0);
});

dbTest("自分をメンバーに戻すと管理情報を返さず、新しいリーダーだけが管理できる", async ({ setupDb, board }) => {
  const { companyId, developmentTeam: { id }, employeeA, employeeB } = board;
  await setupDb.insert(teamMemberships).values({ teamId: id, companyId, employeeId: employeeB.id, role: "member" });
  login(employeeB, true);
  expect((await call(id, change(employeeB.id, employeeB.id, "promote"))).status).toBe(403);
  login(employeeA);
  expect((await call(id, change(employeeA.id, employeeB.id, "promote"))).status).toBe(200);
  const saved = await call(id, change(employeeA.id, employeeA.id, "demote", 2));
  expect(saved.status).toBe(204);
  expect(await saved.text()).toBe("");
  expect((await call(id)).status).toBe(403);
  expect((await call(id, change(employeeA.id, employeeA.id, "promote", 3))).status).toBe(403);
  login(employeeB);
  const state = readMembers(await (await call(id)).json(), id);
  expect(state.version).toBe(3);
  expect(state.members.filter(m => m.role === "leader")).toMatchObject([{ employeeId: employeeB.id }]);
  expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, id))).toHaveLength(2);
});

for (const other of ["demote", "remove"] as const) {
  dbTest("リーダー2人の同時操作で必ず1人残る（自分の役割変更と " + other + "）", async ({ setupDb, board }) => {
    const { companyId, developmentTeam: { id }, employeeA, employeeB } = board;
    await setupDb.insert(teamMemberships).values({ teamId: id, companyId, employeeId: employeeB.id, role: "leader" });
    const a = login(employeeA), b = login(employeeB);
    const results = await Promise.all([
      changeTeamMembership(a, id, change(employeeA.id, employeeA.id, "demote")),
      changeTeamMembership(b, id, change(employeeB.id, employeeB.id, other)),
    ]);
    expect(results.sort()).toEqual(["conflict", "saved"]);
    const active = await setupDb.select().from(teamMemberships).where(and(eq(teamMemberships.teamId, id), isNull(teamMemberships.leftAt)));
    const remaining = active.filter(m => m.role === "leader");
    expect(remaining).toHaveLength(1);
    const actor = remaining[0].employeeId === a.employeeId ? a : b;
    expect(await changeTeamMembership(actor, id, change(actor.employeeId, actor.employeeId, "demote", 2))).toBe("last-leader");
    expect((await setupDb.select().from(teams).where(eq(teams.id, id)))[0].settingsVersion).toBe(2);
    expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, id))).toHaveLength(1);
  });
}

dbTest("利用開始前・パスワード未登録の社員を昇格させず、未開始のリーダーだけを残さない", async ({ setupDb, board }) => {
  const { employeeA, companyId, developmentTeam: { id } } = board;
  login(employeeA);
  let version = 1;
  for (const status of [
    { activatedAt: null, passwordHash: "test" },
    { activatedAt: new Date(), passwordHash: null },
    { activatedAt: new Date(), passwordHash: "" },
  ]) {
    const employeeId = randomUUID();
    await setupDb.insert(employees).values({
      id: employeeId, companyId, employeeCode: "C" + version, fullName: "未開始", email: employeeId + "@example.com", ...status,
    });
    expect((await call(id, change(employeeA.id, employeeId, "add", version))).status).toBe(200);
    version++;
    expect((await call(id, change(employeeA.id, employeeId, "promote", version))).status).toBe(409);
    const data = readMembers(await (await call(id)).json(), id);
    expect(data.members.find(m => m.employeeId === employeeId)).toMatchObject({ role: "member", isActivated: false });
    expect(() => readMembers({ ...data, members: data.members.map(m => ({ ...m, isActivated: "false" })) }, id)).toThrow();
  }
  const legacy = randomUUID();
  await setupDb.insert(employees).values({ id: legacy, companyId, employeeCode: "D", fullName: "旧リーダー", email: legacy + "@example.com" });
  await setupDb.insert(teamMemberships).values({ companyId, teamId: id, employeeId: legacy, role: "leader" });
  for (const action of ["demote", "remove"] as const) {
    expect((await call(id, change(employeeA.id, employeeA.id, action, version))).status).toBe(409);
  }
  expect(readMembers(await (await call(id)).json(), id).version).toBe(version);
  expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, id))).toHaveLength(3);
  expect((await call(id, change(employeeA.id, legacy, "demote", version))).status).toBe(200);
});

for (const [path, handler] of [["board", boardView], ["requests", requestList]] as const) {
  dbTest(path + " の所属を読んだ直後に昇格しても、役割と操作権限は同じ時点で返る", async ({ setupDb, board }) => {
    const { companyId, employeeA, employeeB } = board;
    const id = randomUUID();
    await setupDb.insert(teams).values({ id, companyId, name: "同時変更", creationMode: "approval_required" });
    await setupDb.insert(teamMemberships).values([
      { companyId, teamId: id, employeeId: employeeA.id, role: "leader" },
      { companyId, teamId: id, employeeId: employeeB.id, role: "member" },
    ]);
    const leader = login(employeeA);
    login(employeeB);
    const read = teamLookup.findTeamForEmployee;
    // 読み取りの途中で別接続の更新を確定させる。実行速度によらず同じ順序で再現する。
    const lookup = vi.spyOn(teamLookup, "findTeamForEmployee").mockImplementationOnce(async (...args) => {
      const team = await read(...args);
      expect(await changeTeamMembership(leader, id, change(employeeA.id, employeeB.id, "promote"))).toBe("saved");
      return team;
    });
    try {
      for (const role of ["member", "leader"]) {
        const request = new NextRequest("http://board/api/teams/" + id + "/" + path, {
          headers: { Cookie: "task_board_employee_session=test" },
        });
        const response = await handler(request, { params: Promise.resolve({ teamId: id }) });
        expect(response.status).toBe(200);
        const data = await response.json();
        expect(data.team.role).toBe(role);
        if (path === "board") {
          expect(data.team.ticketPermissions).toEqual({ mode: role === "leader" ? "direct" : "request", canAssign: role === "leader" });
          expect(data.team.assigneeOptions).toHaveLength(role === "leader" ? 2 : 0);
        } else expect(data.canReview).toBe(role === "leader");
      }
    } finally {
      lookup.mockRestore();
    }
  });
}

dbTest("空白・濁点・不可視文字の違いを越えて追加候補・所属者・担当者を区別し、旧氏名が空でも表示する", async ({ board, setupDb }) => {
  const { companyId, employeeA, developmentTeam: { id } } = board;
  login(employeeA);
  const names = ["検証 ガ", "検証  カ\u3099", "検証　ガ", "検証 \u200bガ", "検証 \u00adガ",
    "検証 \u034fガ", "検証 ガ\u{e0100}", "検証 カ\u00ad\u3099", "　"];
  const rows = names.map((fullName, i) => ({
    companyId, id: randomUUID(), employeeCode: "TEMP-" + i, fullName, email: i + "@example.test",
  }));
  await setupDb.insert(employees).values(rows);
  for (const phase of ["candidates", "members"] as const) {
    if (phase === "members") {
      await setupDb.insert(teamMemberships).values(rows.map(row => ({
        companyId, teamId: id, employeeId: row.id, role: "member" as const,
      })));
    }
    const options = readMembers(await (await call(id)).json(), id)[phase];
    const assignees = phase === "members" ? await listActiveAssignees({ employeeId: employeeA.id, companyId }, id) : null;
    for (const row of rows) {
      const name = options.find(o => o.employeeId === row.id)?.name;
      if (row.fullName.trim()) expect(name).toBe(row.fullName + "［" + row.id.slice(0, 8) + "］");
      else expect(name).toContain("氏名を表示できません");
      if (assignees) expect(assignees.find(o => o.employeeId === row.id)?.fullName).toBe(name);
    }
  }
});
