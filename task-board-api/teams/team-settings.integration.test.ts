import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
import { parseSettingsChange, PERMISSIONS, readSettings } from "@team-task-board/board-contracts/settings";
import { getDb } from "@team-task-board/db-client";
import { adminEvents } from "../../platform-api/db/schema/admin-events";
import { GET, PATCH } from "../app/api/teams/[teamId]/settings/route";
import { teamMemberships, teams } from "../db/schema/teams";
import { teamMemberPermissions } from "../db/schema/ticket-creation";
import { dbTest } from "../test/board-db-test";
import { addTicket, login } from "../test/ticket-change-test";
import { requestAccess } from "../requests/request-access";
import { getTicketActionPermissions, getTicketPermissions } from "./get-ticket-permissions";
import { changeTicketStatus } from "../tickets/change-ticket-status";
import { getTicketDetail } from "../tickets/get-ticket-detail";
import { lockTeamRules } from "./lock-team-rules";

const makePatch = (expectedViewerEmployeeId: string) => ({ expectedViewerEmployeeId, version: 1, rules: { selfAssignEnabled: false }, permissions: [] });
function call(teamId: string, body?: unknown, site = "same-origin", cookie = "sample") {
  const req = new NextRequest(`http://board/api/teams/${teamId}/settings`, {
    method: body === undefined ? "GET" : "PATCH", body: JSON.stringify(body),
    headers: { Cookie: "task_board_employee_session=" + cookie, "sec-fetch-site": site },
  });
  const handler = body === undefined ? GET : PATCH;
  return handler(req, { params: Promise.resolve({ teamId }) });
}

test("設定の差分だけを受け取り、二重指定や操作対象外の列を拒否する", () => {
  const patch = makePatch(randomUUID());
  const item = { code: "approve", employeeId: randomUUID(), granted: true };
  expect(parseSettingsChange({ ...patch, permissions: [item] })).toHaveProperty("change");
  for (const value of [
    null, { ...patch, version: 0 }, { ...patch, role: "leader" }, { ...patch, rules: { lastTicketNo: 2 } },
    { ...patch, rules: { approvalScope: "everyone" } }, { ...patch, permissions: [item, { ...item, granted: false }] },
    { ...patch, permissions: [{ ...item, code: "unknown" }] }, { ...patch, permissions: [null] },
  ]) expect(parseSettingsChange(value)).toHaveProperty("issue");
});

dbTest("設定は対象チームの現役リーダーのみ。一般メンバー、会社管理者、脱退者に一覧を返さない", async ({ setupDb, board }) => {
  const { companyId, developmentTeam: { id: teamId }, employeeA, employeeB, salesTeam } = board;
  const patch = makePatch(employeeA.id);
  await setupDb.insert(teamMemberships).values([
    { companyId, teamId, employeeId: employeeB.id, role: "member" },
    { companyId, teamId: salesTeam.id, employeeId: employeeB.id, role: "leader", leftAt: new Date() },
  ]);
  login(employeeB, true);
  for (const body of [undefined, patch]) {
    expect((await call(salesTeam.id, body)).status).toBe(404);
    const denied = await call(teamId, body);
    expect(denied.status).toBe(403);
    expect(await denied.json()).not.toHaveProperty("members");
  }
  login(employeeA);
  expect((await call(teamId, patch, "same-origin", "")).status).toBe(401);
  expect((await call(teamId, patch, "cross-site")).status).toBe(403);
  expect((await call(teamId, { ...patch, rules: { approvalScope: "bad" } })).status).toBe(400);
  expect((await call("bad")).status).toBe(404);
  expect((await call(salesTeam.id)).status).toBe(404);
  const response = await call(teamId);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body = await response.json();
  const data = readSettings(body, teamId);
  expect(data.team.viewerEmployeeId).toBe(employeeA.id);
  expect(() => readSettings({ ...body, team: { ...body.team, viewerEmployeeId: employeeB.id } }, teamId)).toThrow();
  expect(data.version).toBe(1);
  expect(data.members).toHaveLength(2);
  expect(() => readSettings(body, salesTeam.id)).toThrow();
  expect(() => readSettings({ ...body, rules: {} }, teamId)).toThrow();
  expect(() => readSettings({ ...body, members: [...body.members, body.members[0]] }, teamId)).toThrow();
});

dbTest("9種類の権限の付与と解除が各機能に反映され、実際の差分だけを記録する", async ({ setupDb, board }) => {
  const { companyId, developmentTeam: { id: teamId }, employeeA, employeeB } = board;
  const employeeId = employeeB.id;
  await setupDb.insert(teamMemberships).values({ teamId, companyId, employeeId, role: "member" });
  const ticketId = await addTicket(setupDb, teamId, employeeA);
  const member = login(employeeB);
  login(employeeA);
  const events = () => setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, teamId));
  const permissions = PERMISSIONS.map(code => ({ employeeId, code, granted: true }));
  const rules = { creationMode: "selected_direct", selfAssignEnabled: false, approvalScope: "selected_members",
    editScope: "selected_members", reassignScope: "selected_members" };
  const response = await call(teamId, { expectedViewerEmployeeId: employeeA.id, version: 1, rules, permissions });
  expect(response.status).toBe(200);
  const saved = readSettings(await response.json(), teamId);
  expect(saved.version).toBe(2);
  expect(saved.rules).toEqual(rules);
  expect(saved.members.find(m => m.employeeId === employeeId)?.permissions).toHaveLength(9);
  expect(await events()).toHaveLength(10);
  expect(await events()).toContainEqual(expect.objectContaining({
    eventType: "permission_granted", targetEmployeeId: employeeId, actorEmployeeId: employeeA.id,
    beforeValues: { code: "approve", granted: false }, afterValues: { code: "approve", granted: true },
  }));

  async function check(granted: boolean) {
    expect(await getTicketPermissions(member, teamId)).toEqual({ mode: granted ? "direct" : "forbidden", canAssign: granted });
    expect((await requestAccess(getDb(), member, teamId))?.canReview).toBe(granted);
    const actions = await getTicketActionPermissions(member, teamId, { archivedAt: null, assigneeEmployeeId: employeeA.id });
    expect(actions?.canEdit).toBe(granted);
    expect(actions?.canArchive).toBe(granted);
    expect(actions?.canDeleteAttachment(employeeA.id)).toBe(granted);
    expect(actions?.assignment).toMatchObject({ canReassign: granted, canUnassign: granted });
    const unassigned = await getTicketDetail(member, teamId, ticketId);
    expect(unassigned?.canChangeStatus).toBe(granted);
    expect(unassigned?.assignment).toMatchObject({ canClaim: false, canAssign: granted });
  }
  await check(true);
  const noop = await call(teamId, { expectedViewerEmployeeId: employeeA.id, version: 2, rules, permissions });
  expect((await noop.json()).version).toBe(2);
  expect(await events()).toHaveLength(10);
  const remove = permissions.map(item => ({ ...item, granted: false }));
  expect((await call(teamId, { expectedViewerEmployeeId: employeeA.id, version: 2, rules: {}, permissions: remove })).status).toBe(200);
  await check(false);
  expect(await events()).toHaveLength(19);
});

dbTest("全員・リーダーのみへ切り替えても個別の指定を維持する", async ({ setupDb, board }) => {
  const { companyId, developmentTeam: { id: teamId }, employeeA, employeeB } = board;
  const employeeId = employeeB.id;
  await setupDb.insert(teamMemberships).values({ teamId, companyId, employeeId, role: "member" });
  const viewer = login(employeeB);
  login(employeeA);
  const assigned = [{ employeeId, code: "approve", granted: true }];
  const scopes = ["leaders", "all_members", "selected_members"];
  for (const [index, approvalScope] of scopes.entries()) {
    const response = await call(teamId, {
      expectedViewerEmployeeId: employeeA.id, version: index + 1, rules: { approvalScope, creationMode: "approval_required" }, permissions: index ? [] : assigned,
    });
    expect(response.status).toBe(200);
    expect((await requestAccess(getDb(), viewer, teamId))?.canReview).toBe(index > 0);
    expect((await getTicketPermissions(viewer, teamId))?.mode).toBe("request");
  }
});

dbTest("対象外の社員が1人でもいれば、ルール・権限・管理履歴を一切変更しない", async ({ setupDb, board }) => {
  const { companyId, developmentTeam: { id: teamId }, employeeA, employeeB } = board;
  const patch = makePatch(employeeA.id);
  login(employeeA);
  await setupDb.insert(teamMemberships).values({ teamId, companyId, employeeId: employeeB.id, role: "member", leftAt: new Date() });
  for (const employeeId of [employeeA.id, employeeB.id, randomUUID()]) {
    expect((await call(teamId, { ...patch, permissions: [{ employeeId, code: "archive", granted: true }] })).status).toBe(400);
  }
  const result = readSettings(await (await call(teamId)).json(), teamId);
  expect(result).toMatchObject({ version: 1, rules: { selfAssignEnabled: true }, members: [{ employeeId: employeeA.id }] });
  expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, teamId))).toHaveLength(0);
});

dbTest("同じ版で2人のリーダーが同時保存すると一方だけ確定し、409で最新版が返る", async ({ setupDb, board }) => {
  const { companyId, developmentTeam: { id: teamId }, employeeA, employeeB } = board;
  await setupDb.insert(teamMemberships).values({ teamId, companyId, employeeId: employeeB.id, role: "leader" });
  const { saveTeamSettings } = await import("./save-team-settings");
  const patch = makePatch(employeeA.id);
  const other = login(employeeB);
  login(employeeA);
  const [first, second] = await Promise.all([call(teamId, patch), saveTeamSettings(other, teamId, makePatch(employeeB.id))]);
  expect([first.status, second]).toEqual(first.status === 200 ? [200, "conflict"] : [409, "saved"]);
  const stale = await call(teamId, patch);
  expect(stale.status).toBe(409);
  expect(readSettings(await stale.json(), teamId).version).toBe(2);
  expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, teamId))).toHaveLength(1);
});

dbTest("設定更新を待つチケット操作は、解除後の権限で判定する", async ({ setupDb, board }) => {
  const { companyId, developmentTeam: { id: teamId }, employeeA, employeeB } = board;
  await setupDb.insert(teamMemberships).values({ teamId, companyId, employeeId: employeeB.id, role: "member" });
  await setupDb.insert(teamMemberPermissions).values({ teamId, employeeId: employeeB.id, permissionCode: "change_status" });
  const ticketId = await addTicket(setupDb, teamId, employeeA);
  const member = login(employeeB);
  const move = () => changeTicketStatus(member, teamId, ticketId, {
    expectedWorkStatus: "todo", workStatus: "done", expectedAssigneeEmployeeId: null,
  });
  let pending: ReturnType<typeof move> | undefined;
  await getDb().transaction(async tx => {
    await lockTeamRules(tx, companyId, teamId, "update");
    await tx.delete(teamMemberPermissions).where(eq(teamMemberPermissions.teamId, teamId));
    await tx.update(teams).set({ settingsVersion: 2 }).where(eq(teams.id, teamId));
    pending = move();
    // このトランザクションが相手を実際にブロックしてから解除を確定する。
    await vi.waitFor(async () => {
      const { rows } = await tx.execute(sql`
        select exists (
          select 1 from pg_locks where not granted
          and pg_backend_pid() = any(pg_blocking_pids(pid))
        ) as waiting
      `);
      expect(rows[0].waiting).toBe(true);
    }, { timeout: 2500, interval: 15 });
  });
  expect(await pending).toBe("forbidden");
  expect((await getTicketDetail(member, teamId, ticketId))?.workStatus).toBe("todo");
});

dbTest("別のリーダーへのログイン交代と旧フォームを拒否し、入力不備は指定位置を返す", async ({ setupDb, board }) => {
  const { employeeA, employeeB, companyId, developmentTeam: { id: teamId } } = board;
  await setupDb.insert(teamMemberships).values({ teamId, companyId, employeeId: employeeB.id, role: "leader" });
  login(employeeB);
  expect((await call(teamId, makePatch(employeeA.id))).status).toBe(403);
  const patch = makePatch(employeeB.id);
  const item = { employeeId: employeeA.id, code: "approve", granted: true };
  for (const [body, issue] of [
    [{ version: 1, rules: {}, permissions: [] }, { field: "expectedViewerEmployeeId" }],
    [{ ...patch, version: 0 }, { field: "version" }],
    [{ ...patch, rules: { editScope: "invalid" } }, { field: "editScope" }],
    [{ ...patch, permissions: [item, item] }, { field: "permissions", index: 1 }],
    [{ ...patch, permissions: [item] }, { field: "permissions", index: 0 }],
  ] as const) {
    const response = await call(teamId, body);
    expect(response.status).toBe(400);
    const error = await response.json();
    expect(error).toMatchObject({ issue });
    if (issue.field === "expectedViewerEmployeeId" || issue.field === "version") {
      expect(error.message).toContain("再読み込み");
    } else {
      expect(error.message).not.toContain("再読み込み");
    }
  }
  const latest = readSettings(await (await call(teamId)).json(), teamId);
  expect(latest.version).toBe(1);
  expect(latest.rules.selfAssignEnabled).toBe(true);
  expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, teamId))).toHaveLength(0);
});
