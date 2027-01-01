import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect, vi } from "vitest";
import { readBoard, type BoardSortOrder } from "@team-task-board/board-contracts/tickets";
import { getDb } from "@team-task-board/db-client";
import { waitForSecondTransaction } from "@team-task-board/db-client/testing";
import { employees } from "../../platform-api/db/schema/accounts";
import { adminEvents } from "../../platform-api/db/schema/admin-events";
import { GET, PATCH } from "../app/api/teams/[teamId]/board/route";
import { boardPreferences } from "../db/schema/board-preferences";
import { teams, teamMemberships } from "../db/schema/teams";
import { tickets } from "../db/schema/tickets";
import { ticketEvents } from "../db/schema/ticket-creation";
import { dbTest } from "../test/board-db-test";
import { addTicket, login } from "../test/ticket-change-test";
import * as lookup from "./list-teams-for-employee";
import { changeTeamMembership } from "./change-team-membership";
import { saveBoardSortOrder } from "./board-preferences";
import { lockTeamRules } from "./lock-team-rules";

function call(teamId: string, input?: unknown) {
  const req = new NextRequest("http://board/api/teams/" + teamId + "/board", {
    method: input ? "PATCH" : "GET", body: JSON.stringify(input),
    headers: { Cookie: "task_board_employee_session=test", "sec-fetch-site": "same-origin", "content-type": "application/json" },
  });
  return (input ? PATCH : GET)(req, { params: Promise.resolve({ teamId }) });
}

function change(expectedViewerEmployeeId: string, sortOrder: BoardSortOrder, expectedSortOrder: BoardSortOrder = "newest_first") {
  return { expectedViewerEmployeeId, sortOrder, expectedSortOrder };
}

dbTest("同時刻・同一期限・期限なしの順序と設定を一緒に返し、カードや履歴を変更しない", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id } } = board;
  login(employeeA);
  const dates = [null, "2027-01-30", "2027-01-15", null, "2027-01-30", "2027-01-30"];
  for (const [i, dueOn] of dates.entries()) {
    await addTicket(setupDb, id, employeeA, {
      ticketNo: i + 1, title: String(i + 1), dueOn, createdAt: new Date(i < 3 ? "2027-01-02" : "2027-01-01"),
    });
  }
  const readTickets = () => setupDb.select().from(tickets).where(eq(tickets.teamId, id)).orderBy(tickets.ticketNo);
  const before = await readTickets();
  const check = async (order: BoardSortOrder, titles: string) => {
    const response = readBoard(await (await call(id)).json());
    expect(response.sortOrder).toBe(order);
    expect(response.columns[0].tickets.map(row => row.title).join("")).toBe(titles);
  };
  await check("newest_first", "321654");
  expect((await call(id, change(employeeA.id, "oldest_first"))).status).toBe(204);
  await check("oldest_first", "456123");
  expect((await call(id, change(employeeA.id, "due_soonest", "oldest_first"))).status).toBe(204);
  await check("due_soonest", "326514");
  expect((await call(id, change(employeeA.id, "newest_first", "due_soonest"))).status).toBe(204);
  await check("newest_first", "321654");
  expect(await readTickets()).toEqual(before);
  expect(await setupDb.select().from(ticketEvents).innerJoin(tickets, eq(ticketEvents.ticketId, tickets.id))
    .where(eq(tickets.teamId, id))).toEqual([]);
  expect(await setupDb.select().from(adminEvents).where(eq(adminEvents.teamId, id))).toEqual([]);
  expect(await setupDb.select().from(teams).where(eq(teams.id, id))).toMatchObject([{ settingsVersion: 1 }]);
});

dbTest("同名の社員とチームを区別し、役割変更・再加入で保持し、社員交代・非所属・脱退時は保存しない", async ({ setupDb, board }) => {
  const { companyId, employeeA, developmentTeam: { id, name } } = board;
  const leader = login(employeeA);
  const member = { id: randomUUID(), companyId, fullName: employeeA.fullName };
  const otherTeam = { id: randomUUID(), companyId, name };
  await setupDb.insert(employees).values({
    ...member, employeeCode: "C001", email: member.id + "@example.test",
    activatedAt: new Date(), passwordHash: "unused-in-this-test",
  });
  await setupDb.insert(teams).values(otherTeam);
  await setupDb.insert(teamMemberships).values([
    { teamId: otherTeam.id, companyId, employeeId: member.id, role: "member" },
    { teamId: id, companyId, employeeId: member.id, role: "member" },
  ]);
  const update = change(member.id, "due_soonest");
  expect((await call(id, update)).status).toBe(403);
  expect((await call(otherTeam.id, change(employeeA.id, "oldest_first"))).status).toBe(404);
  expect(await saveBoardSortOrder({ ...leader, companyId: randomUUID() }, id, change(employeeA.id, "due_soonest"))).toBe("missing");
  login(member);
  expect((await call(id, update)).status).toBe(204);
  const read = async (teamId: string) => readBoard(await (await call(teamId)).json()).sortOrder;
  expect(await read(otherTeam.id)).toBe("newest_first");
  expect(await read(id)).toBe("due_soonest");
  login(employeeA);
  expect(await read(id)).toBe("newest_first");
  const membership = { expectedViewerEmployeeId: employeeA.id, employeeId: member.id };
  expect(await changeTeamMembership(leader, id, { ...membership, action: "promote", version: 1 })).toBe("saved");
  login(member);
  expect(await read(id)).toBe("due_soonest");
  expect(await changeTeamMembership(leader, id, { ...membership, action: "remove", version: 2 })).toBe("saved");
  expect((await call(id)).status).toBe(404);
  expect((await call(id, change(member.id, "oldest_first", "due_soonest"))).status).toBe(404);
  expect(await changeTeamMembership(leader, id, { ...membership, action: "add", version: 3 })).toBe("saved");
  expect(await read(id)).toBe("due_soonest");
  expect(await setupDb.select().from(boardPreferences).where(eq(boardPreferences.teamId, id)))
    .toMatchObject([{ employeeId: member.id, sortOrder: "due_soonest" }]);
});

// 同時開始だけでは直列実行との違いが分からない。先行保存を確定直前で止めて待機を確認する。
for (const rollback of [false, true]) {
  for (const same of [true, false]) {
    dbTest(`初回に${same ? "同じ順" : "異なる順"}を選び、先行保存の${rollback ? "取消" : "確定"}を待つ`, async ({ setupDb, board }) => {
      const { employeeA, developmentTeam: { id } } = board;
      login(employeeA);
      const next = same ? "oldest_first" : "due_soonest";
      const rows = () => setupDb.select().from(boardPreferences).where(eq(boardPreferences.teamId, id));
      const db = getDb(), transact = db.transaction.bind(db);
      let pending: ReturnType<typeof call> | undefined;
      let observed = false;
      const log = rollback ? vi.spyOn(console, "error").mockImplementation(() => {}) : null;
      const spy = vi.spyOn(db, "transaction").mockImplementationOnce((work, options) =>
        transact(async tx => {
          const saved = await work(tx);
          pending = call(id, change(employeeA.id, next));
          await waitForSecondTransaction(tx);
          expect(await rows()).toEqual([]);
          observed = true;
          if (rollback) throw new Error("先行保存の取消");
          return saved;
        }, options));
      try {
        const first = await call(id, change(employeeA.id, "oldest_first"));
        const second = await pending;
        expect(observed).toBe(true);
        expect(first.status).toBe(rollback ? 503 : 204);
        expect(second?.status).toBe(rollback || same ? 204 : 409);
        expect(await rows()).toMatchObject([{ employeeId: employeeA.id, sortOrder: rollback ? next : "oldest_first" }]);
      } finally { spy.mockRestore(); log?.mockRestore(); }
    });
  }
}

dbTest("同値の再送や競合では更新日時も変えない", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id } } = board;
  login(employeeA);
  expect((await call(id, change(employeeA.id, "oldest_first"))).status).toBe(204);
  const rows = () => setupDb.select().from(boardPreferences).where(eq(boardPreferences.teamId, id));
  const before = await rows();
  expect(before).toHaveLength(1);
  expect((await call(id, change(employeeA.id, before[0].sortOrder))).status).toBe(204);
  expect((await call(id, change(employeeA.id, "due_soonest"))).status).toBe(409);
  expect(await rows()).toEqual(before);
});

dbTest("チームのロック待ちで脱退した場合は設定を作らない", async ({ setupDb, board }) => {
  const { companyId, employeeA, developmentTeam: { id } } = board;
  const viewer = login(employeeA);
  let pending: ReturnType<typeof saveBoardSortOrder> | undefined;
  await getDb().transaction(async tx => {
    await lockTeamRules(tx, companyId, id, "update");
    pending = saveBoardSortOrder(viewer, id, change(employeeA.id, "due_soonest"));
    await waitForSecondTransaction(tx);
    await tx.update(teamMemberships).set({ leftAt: new Date() })
      .where(and(eq(teamMemberships.teamId, id), eq(teamMemberships.employeeId, employeeA.id)));
  });
  expect(await pending).toBe("missing");
  expect(await setupDb.select().from(boardPreferences).where(eq(boardPreferences.teamId, id))).toEqual([]);
});

dbTest("所属確認の直後に並び順が変わっても、同じ時点の設定と列を返す", async ({ setupDb, board }) => {
  const { employeeA, developmentTeam: { id } } = board;
  const viewer = login(employeeA);
  for (const ticketNo of [1, 2]) {
    await addTicket(setupDb, id, employeeA, { ticketNo, title: String(ticketNo), createdAt: new Date(1000 * ticketNo) });
  }
  const read = lookup.findTeamForEmployee;
  const spy = vi.spyOn(lookup, "findTeamForEmployee").mockImplementationOnce(async (...args) => {
    const team = await read(...args);
    expect(await saveBoardSortOrder(viewer, id, change(employeeA.id, "oldest_first"))).toBe("saved");
    return team;
  });
  try {
    for (const [order, titles] of [["newest_first", ["2", "1"]], ["oldest_first", ["1", "2"]]]) {
      const result = readBoard(await (await call(id)).json());
      expect(result.sortOrder).toBe(order);
      expect(result.columns[0].tickets.map(row => row.title)).toEqual(titles);
    }
  } finally {
    spy.mockRestore();
  }
});
