import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
import { parseGrantChange, readTeamCreationGrants } from "@team-task-board/board-contracts/team-creation-grants";
import { employees, companies } from "../../platform-api/db/schema/accounts";
import { adminEvents } from "../../platform-api/db/schema/admin-events";
import { GET, PATCH } from "../app/api/team-creation-grants/route";
import { teamCreationGrants } from "../db/schema/teams";
import type { openTestSetupDb } from "@team-task-board/db-client/testing";
import { dbTest } from "../test/board-db-test";
import { login } from "../test/ticket-change-test";
import { canCreateTeam } from "./can-create-team";

async function addAdmin(db: Awaited<ReturnType<typeof openTestSetupDb>>, companyId: string) {
  const id = randomUUID();
  await db.insert(employees).values({
    id, companyId, employeeCode: id, fullName: "管理者", email: id + "@example.test",
    isCompanyAdmin: true, activatedAt: new Date(), passwordHash: "unused",
  });
  return { companyId, id };
}

function call(body?: unknown, site = "same-origin", cookie = "sample") {
  const request = new NextRequest("http://board/api/team-creation-grants", {
    method: body ? "PATCH" : "GET", body: JSON.stringify(body),
    headers: { Cookie: "task_board_employee_session=" + cookie, "sec-fetch-site": site, "content-type": "application/json" },
  });
  return body ? PATCH(request) : GET(request);
}

const grant = (expectedViewerEmployeeId: string, employeeId: string) => ({ expectedViewerEmployeeId, employeeId, action: "grant" });

test("作成権限の入力と応答の不備を拒否する", () => {
  const input = grant(randomUUID(), randomUUID());
  expect(parseGrantChange(input)).toEqual(input);
  for (const row of [{ ...input, companyId: randomUUID() }, { ...input, action: "admin" },
    { ...input, expectedViewerEmployeeId: undefined }, { ...input, employeeId: "invalid" }]) {
    expect(parseGrantChange(row)).toBeNull();
  }
  for (const ids of [null, ["invalid"], [input.employeeId, input.employeeId.toUpperCase()]]) {
    expect(() => readTeamCreationGrants({ viewerEmployeeId: input.expectedViewerEmployeeId, grantedEmployeeIds: ids })).toThrow();
  }
});

dbTest("未認証・リーダーのみ・本人交代・不正な更新を拒否する", async ({ board, setupDb }) => {
  const { employeeA: a, employeeB: b, companyId } = board;
  const input = grant(a.id, b.id);
  expect((await call(undefined, "same-origin", "")).status).toBe(401);
  login(a);
  expect((await call()).status).toBe(403);
  expect((await call(input)).status).toBe(403);
  login(a, true);
  expect((await call({ ...input, companyId })).status).toBe(400);
  expect((await call(input)).status).toBe(403);
  login(await addAdmin(setupDb, companyId), true);
  expect((await call(input)).status).toBe(403);
  expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.companyId, companyId))).toEqual([]);
});

dbTest("送信元だけが違う会社管理者の変更を拒否し、同じ内容の正規の変更は保存する", async ({ board, setupDb }) => {
  const { companyId, employeeB } = board;
  const admin = await addAdmin(setupDb, companyId);
  login(admin, true);
  const input = grant(admin.id, employeeB.id);
  const target = { companyId, employeeId: employeeB.id };
  const events = () => setupDb.select().from(adminEvents).where(eq(adminEvents.companyId, companyId));

  expect((await call(input, "cross-site")).status).toBe(403);
  expect(await canCreateTeam(target)).toBe(false);
  expect(await events()).toHaveLength(0);
  expect((await call(input, "same-origin")).status).toBe(204);
  expect(await canCreateTeam(target)).toBe(true);
  expect(await events()).toHaveLength(1);
});

for (const action of ["grant", "revoke"]) {
  dbTest("履歴の登録に失敗したら権限の変更も取り消す " + action, async ({ board, setupDb }) => {
    const { companyId, employeeB } = board;
    const admin = await addAdmin(setupDb, companyId);
    login(admin, true);
    const target = { companyId, employeeId: employeeB.id };
    const before = action === "revoke";
    if (before) await setupDb.insert(teamCreationGrants).values(target);

    // このテストの履歴INSERTの操作者だけを存在しないIDに置き換え、実DBの外部キーで失敗させる。
    const actor = vi.spyOn(adminEvents.actorEmployeeId, "mapToDriverValue").mockReturnValueOnce(randomUUID());
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await call({ ...grant(admin.id, employeeB.id), action });
      expect(actor).toHaveBeenCalledWith(admin.id);
      expect(result.status).toBe(503);
      expect(log).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
        cause: expect.objectContaining({ code: "23503", constraint: "admin_events_company_actor_fk" }),
      }));
    } finally {
      actor.mockRestore();
      log.mockRestore();
    }
    expect(await canCreateTeam(target)).toBe(before);
    expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.companyId, companyId))).toHaveLength(0);
  });
}

dbTest("未所属社員への同時付与と解除で、変更と管理履歴はそれぞれ1件だけ確定する", async ({ board, setupDb }) => {
  const { employeeB: b, companyId } = board;
  const a = await addAdmin(setupDb, companyId);
  const viewer = login(a, true);
  expect(await canCreateTeam(viewer)).toBe(false);
  for (const action of ["grant", "revoke"]) {
    const input = { ...grant(a.id, b.id), action };
    const replies = await Promise.all([call(input), call(input)]);
    expect(replies.map(r => r.status).sort()).toEqual([204, 409]);
    expect(replies.every(r => r.headers.get("Cache-Control") === "no-store")).toBe(true);
    const granted = action === "grant";
    expect(await canCreateTeam({ companyId, employeeId: b.id })).toBe(granted);
    expect(readTeamCreationGrants(await (await call()).json()))
      .toEqual({ viewerEmployeeId: a.id, grantedEmployeeIds: granted ? [b.id] : [] });
    const events = await setupDb.select().from(adminEvents).where(eq(adminEvents.companyId, companyId))
      .orderBy(adminEvents.occurredAt);
    expect(events).toHaveLength(granted ? 1 : 2);
    expect(events.at(-1)).toMatchObject({
      companyId, teamId: null, targetEmployeeId: b.id, actorEmployeeId: a.id,
      eventType: "team_creation_grant_changed", beforeValues: { canCreateTeam: !granted }, afterValues: { canCreateTeam: granted },
    });
  }
});

dbTest("他社の社員と作成権限を表示・変更しない", async ({ board, setupDb }) => {
  const { companyId, employeeA: same } = board;
  const a = await addAdmin(setupDb, companyId);
  const company = randomUUID(), id = randomUUID();
  const [source] = await setupDb.select().from(companies).where(eq(companies.id, companyId));
  await setupDb.transaction(async tx => {
    await tx.insert(companies).values({ id: company, companyCode: company, name: "他社", createdByOperatorId: source.createdByOperatorId });
    await tx.insert(employees).values({ companyId: company, id, employeeCode: same.employeeCode, fullName: same.fullName, email: id + "@example.test" });
    await tx.insert(teamCreationGrants).values({ companyId: company, employeeId: id });
  });
  try {
    login(a, true);
    expect((await (await call()).json()).grantedEmployeeIds).toEqual([]);
    for (const action of ["grant", "revoke"]) expect((await call({ ...grant(a.id, id), action })).status).toBe(404);
    expect(await canCreateTeam({ companyId: company, employeeId: id })).toBe(true);
    expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.companyId, companyId))).toEqual([]);
  } finally {
    await setupDb.transaction(async tx => {
      await tx.delete(teamCreationGrants).where(eq(teamCreationGrants.companyId, company));
      await tx.delete(employees).where(eq(employees.id, id));
      await tx.delete(companies).where(eq(companies.id, company));
    });
  }
});

dbTest("保存直前に会社管理者の行が消えた場合は変更を確定しない", async ({ board, setupDb }) => {
  const { employeeB: b, companyId } = board;
  const a = await addAdmin(setupDb, companyId);
  login(a, true);
  let saving: ReturnType<typeof call> | undefined;
  await setupDb.transaction(async tx => {
    await tx.delete(employees).where(eq(employees.id, a.id));
    saving = call(grant(a.id, b.id));
    await vi.waitFor(async () => {
      const { rows } = await tx.execute(sql`
        select exists (select 1 from pg_locks where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))) as waiting
      `);
      expect(rows[0].waiting).toBe(true);
    }, { timeout: 2500, interval: 15 });
  });
  expect((await saving)?.status).toBe(403);
  expect(await canCreateTeam({ companyId, employeeId: b.id })).toBe(false);
  expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.companyId, companyId))).toEqual([]);
});
