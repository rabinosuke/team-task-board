import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
import { getDb } from "@team-task-board/db-client";
import { waitForSecondTransaction, type openTestSetupDb } from "@team-task-board/db-client/testing";
import { normalizeTeamName, parseTeamCreation, readCreatedTeam } from "@team-task-board/board-contracts/teams";
import { adminEvents } from "../../platform-api/db/schema/admin-events";
import { employees } from "../../platform-api/db/schema/accounts";
import { GET, POST } from "../app/api/teams/route";
import { teams, teamCreationGrants, teamCreationOps, teamMemberships } from "../db/schema/teams";
import { dbTest } from "../test/board-db-test";
import { login } from "../test/ticket-change-test";
import * as listing from "./list-teams-for-employee";

const url = "http://board/api/teams";
const cookie = { Cookie: "task_board_employee_session=sample" };
const send = (expectedViewerEmployeeId: string, key: string, name = "新チーム", extra = {}) =>
  POST(new NextRequest(url, { method: "POST", body: JSON.stringify({ name, expectedViewerEmployeeId }),
    headers: { ...cookie, "Content-Type": "application/json", "Idempotency-Key": key, ...extra } }));

type Setup = Awaited<ReturnType<typeof openTestSetupDb>>;
async function records(db: Setup, companyId: string, count: number) {
  const created = await db.select().from(teams).where(eq(teams.companyId, companyId));
  const members = await db.select().from(teamMemberships).where(eq(teamMemberships.companyId, companyId));
  const events = await db.select().from(adminEvents).where(eq(adminEvents.companyId, companyId));
  const ops = await db.select().from(teamCreationOps).where(eq(teamCreationOps.companyId, companyId));
  expect([created.length - 2, members.length - 1, events.length, ops.length]).toEqual(Array(4).fill(count));
  for (const op of ops) {
    const { teamId, employeeId } = op;
    const team = created.find(t => t.id === teamId);
    expect(team).toMatchObject({ creationMode: "all_direct", approvalScope: "leaders", editScope: "leaders",
      reassignScope: "leaders", selfAssignEnabled: true, settingsVersion: 1, lastTicketNo: 0 });
    expect(members.find(m => m.teamId === teamId)).toMatchObject({ employeeId, role: "leader", leftAt: null });
    expect(events.find(e => e.teamId === teamId)).toMatchObject({ eventType: "team_created",
      actorEmployeeId: employeeId, targetEmployeeId: employeeId, beforeValues: null, afterValues: { name: team?.name, role: "leader" } });
  }
  return ops;
}

test("チーム作成の単一行・表示文字・長さ・本人と応答の照合", () => {
  const limit = "𠮷".repeat(100);
  expect(normalizeTeamName("　" + limit + " ")).toBe(limit);
  expect(normalizeTeamName("  組  A　か\u3099  ")).toBe("組  A　か\u3099");
  for (const name of [null, "", "　", "\u3099\u200b", "x\r", "a\u2028b", "\tA", "\0", "\ud800", limit + "字"]) {
    expect(normalizeTeamName(name)).toBeNull();
  }
  const viewer = randomUUID(), id = randomUUID();
  const input = { name: "総務", expectedViewerEmployeeId: viewer };
  for (const extra of [{ role: "leader" }, { companyId: id }, { expectedViewerEmployeeId: "bad" }]) {
    expect(parseTeamCreation({ ...input, ...extra }, id)).toBeNull();
  }
  const sent = { ...input, operationId: id };
  expect(parseTeamCreation(input, id.toUpperCase())).toEqual(sent);
  const reply = { teamId: randomUUID(), viewerEmployeeId: viewer, name: input.name, operationId: id };
  expect(readCreatedTeam(reply, sent)).toBe(reply.teamId);
  for (const wrong of [{ teamId: "bad" }, { viewerEmployeeId: id }, { operationId: viewer }, { name: "別" }]) {
    expect(() => readCreatedTeam({ ...reply, ...wrong }, sent)).toThrow();
  }
});

dbTest("未所属から作成・同じ操作の再送・同名の別操作を区別する", async ({ setupDb, board }) => {
  const { companyId, employeeB } = board;
  const { employeeId } = login(employeeB);
  const id = randomUUID();
  await setupDb.insert(teamCreationGrants).values({ companyId, employeeId });
  const res = await send(employeeId, id, "　組  A　か\u3099 ");
  expect(res.status).toBe(201);
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  const body = await res.json();
  expect(body).toEqual({ viewerEmployeeId: employeeId, teamId: expect.any(String), operationId: id, name: "組  A　か\u3099" });
  const repeated = await send(employeeId, id, body.name);
  expect(repeated.headers.get("Idempotency-Replayed")).toBe("true");
  expect(await repeated.json()).toEqual(body);
  expect((await send(employeeId, id, "別名")).status).toBe(409);
  expect(await records(setupDb, companyId, 1)).toMatchObject([{ teamId: body.teamId, operationId: id, employeeId }]);
  const other = await send(employeeId, randomUUID(), body.name);
  expect(other.status).toBe(201);
  expect((await other.json()).teamId).not.toBe(body.teamId);
  await records(setupDb, companyId, 2);
  await setupDb.delete(teamCreationGrants).where(eq(teamCreationGrants.companyId, companyId));
  expect((await send(employeeId, id, body.name)).status).toBe(403);
  expect((await listing.listTeamsForEmployee({ companyId, employeeId }))).toHaveLength(2);
});

dbTest("作成権限、本人、所属会社、利用開始、送信元、操作IDを確認し拒否時に登録しない", async ({ setupDb, board }) => {
  const { companyId, employeeA: a, employeeB: b } = board;
  const key = randomUUID();
  login(a, true);
  expect((await POST(new NextRequest(url, { method: "POST" }))).status).toBe(401);
  expect((await send(a.id, key)).status).toBe(403);
  await setupDb.insert(teamCreationGrants).values({ companyId, employeeId: a.id });
  expect((await send(b.id, key)).status).toBe(403);
  expect((await send(a.id, key, "広報", { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
  expect((await send(a.id, key, "広報", { "Content-Type": "text/plain" })).status).toBe(400);
  expect((await send(a.id, key, "　")).status).toBe(400);
  expect((await send(a.id, "bad")).status).toBe(400);
  login({ ...a, companyId: randomUUID() });
  expect((await send(a.id, key)).status).toBe(403);
  const pending = { companyId, id: randomUUID(), employeeCode: "new", fullName: "未開始", email: "new@example.test" };
  await setupDb.insert(employees).values(pending);
  await setupDb.insert(teamCreationGrants).values({ companyId, employeeId: pending.id });
  login(pending);
  expect((await send(pending.id, key)).status).toBe(403);
  await records(setupDb, companyId, 0);
});

dbTest("履歴登録に失敗したらチーム・リーダー・操作も取り消す", async ({ setupDb, board }) => {
  const { companyId, employeeB } = board;
  const { employeeId } = login(employeeB);
  await setupDb.insert(teamCreationGrants).values({ companyId, employeeId });
  const actor = vi.spyOn(adminEvents.actorEmployeeId, "mapToDriverValue").mockReturnValueOnce(randomUUID());
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect((await send(employeeId, randomUUID())).status).toBe(503);
    expect(actor).toHaveBeenCalledWith(employeeId);
    expect(log).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      cause: expect.objectContaining({ constraint: "admin_events_company_actor_fk" }),
    }));
  } finally { actor.mockRestore(); log.mockRestore(); }
  await records(setupDb, companyId, 0);
});

for (const rollback of [false, true]) {
  for (const same of [true, false]) {
    dbTest(`作成の${same ? "同じ操作" : "同名の別操作"}が先行処理の${rollback ? "取消" : "確定"}を待つ`, async ({ setupDb, board }) => {
      const { companyId, employeeB } = board;
      const { employeeId } = login(employeeB);
      await setupDb.insert(teamCreationGrants).values({ companyId, employeeId });
      const id = randomUUID(), next = same ? id : randomUUID();
      const db = getDb(), transact = db.transaction.bind(db);
      let pending: ReturnType<typeof send> | undefined;
      let observed = false;
      const log = rollback ? vi.spyOn(console, "error").mockImplementation(() => {}) : null;
      const spy = vi.spyOn(db, "transaction").mockImplementationOnce((work, options) =>
        transact(async tx => {
          const saved = await work(tx);
          pending = send(employeeId, next);
          await waitForSecondTransaction(tx);
          await records(setupDb, companyId, 0);
          observed = true;
          if (rollback) throw new Error("先行登録の取消");
          return saved;
        }, options));
      try {
        const first = await send(employeeId, id);
        const second = await pending;
        expect(observed).toBe(true);
        expect(first.status).toBe(rollback ? 503 : 201);
        expect(second?.status).toBe(201);
        expect(second?.headers.get("Idempotency-Replayed")).toBe(!rollback && same ? "true" : null);
        const ops = await records(setupDb, companyId, rollback || same ? 1 : 2);
        expect(ops.find(o => o.operationId === next)?.teamId).toBe((await second?.json()).teamId);
        if (!rollback) expect(ops.find(o => o.operationId === id)?.teamId).toBe((await first.json()).teamId);
      } finally { spy.mockRestore(); log?.mockRestore(); }
    });
  }

  dbTest(`作成が権限解除の${rollback ? "取消" : "確定"}を待って判断する`, async ({ setupDb, board }) => {
    const { companyId, employeeB } = board;
    const { employeeId } = login(employeeB);
    await setupDb.insert(teamCreationGrants).values({ companyId, employeeId });
    let pending: ReturnType<typeof send> | undefined;
    const stop = new Error("解除を取り消す");
    await setupDb.transaction(async tx => {
      await tx.delete(teamCreationGrants).where(eq(teamCreationGrants.employeeId, employeeId));
      pending = send(employeeId, randomUUID());
      await waitForSecondTransaction(tx);
      if (rollback) throw stop;
    }).catch(error => { if (error !== stop) throw error; });
    expect((await pending)?.status).toBe(rollback ? 201 : 403);
    await records(setupDb, companyId, rollback ? 1 : 0);
  });
}

dbTest("一覧と作成権限は同じ時点で読み、途中での付与は次回だけ反映する", async ({ setupDb, board }) => {
  const { companyId, employeeB } = board;
  const { employeeId } = login(employeeB);
  const original = listing.listTeamsForEmployee;
  const spy = vi.spyOn(listing, "listTeamsForEmployee").mockImplementationOnce(async (...args) => {
    const list = await original(...args);
    await setupDb.insert(teamCreationGrants).values({ companyId, employeeId });
    return list;
  });
  const list = async () => (await (await GET(new NextRequest(url, { headers: cookie }))).json()).permissions;
  try {
    expect((await list()).canCreateTeam).toBe(false);
    expect((await list()).canCreateTeam).toBe(true);
  } finally { spy.mockRestore(); }
});
