import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { teamMemberships } from "../db/schema/teams";
import { dbTest } from "../test/board-db-test";
import { addTicket } from "../test/ticket-change-test";
import { listCompletedTickets } from "./list-completed-tickets";

dbTest("チーム全員の完了を期限なしで取得し、最終完了日時、番号の降順に並べる", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam: { id: teamId }, salesTeam } = board;
  await setupDb.insert(teamMemberships).values([
    { teamId, companyId, employeeId: employeeB.id, role: "member" },
    { teamId: salesTeam.id, companyId, employeeId: employeeB.id, role: "leader" },
  ]);
  const viewer = { companyId, employeeId: employeeB.id };
  const old = new Date("2024-01-01T10:00:00.000Z");
  const recent = new Date();
  const done = { workStatus: "done", completedAt: old } as const;
  await addTicket(setupDb, salesTeam.id, employeeB, done);
  await addTicket(setupDb, teamId, employeeA, { ticketNo: 1 });
  await addTicket(setupDb, teamId, employeeA, { ticketNo: 2, workStatus: "in_progress" });
  await addTicket(setupDb, teamId, employeeA, { ticketNo: 3, approvalStatus: "pending", workStatus: null });
  expect(await listCompletedTickets(viewer, teamId)).toEqual([]);

  const archived = await addTicket(setupDb, teamId, employeeA, {
    ...done, ticketNo: 4, archivedAt: recent, description: "一覧に含めない",
  });
  await addTicket(setupDb, teamId, employeeA, {
    ...done, ticketNo: 5, completedAt: recent, assigneeEmployeeId: employeeA.id,
  });
  await addTicket(setupDb, teamId, employeeA, {
    ...done, ticketNo: 6, approvalStatus: "approved", assigneeEmployeeId: employeeB.id,
  });
  const result = await listCompletedTickets(viewer, teamId);
  expect(result.map((ticket) => ticket.ticketNo)).toEqual([5, 6, 4]);
  expect(result[0]).toMatchObject({ assigneeName: employeeA.fullName, completedAt: recent.toISOString() });
  expect(result[1]).toMatchObject({ assigneeName: employeeB.fullName, archivedAt: null });
  expect(result[2]).toEqual({
    id: archived, title: "担当確認", ticketNo: 4, workStatus: "done",
    assigneeEmployeeId: null, assigneeName: null, dueDate: null,
    completedAt: old.toISOString(), archivedAt: recent.toISOString(),
  });
});

dbTest("一覧の検索時にも会社と現役の所属を確認する", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam: { id: teamId } } = board;
  await addTicket(setupDb, teamId, employeeA, { workStatus: "done", completedAt: new Date() });
  const viewer = { companyId, employeeId: employeeB.id };
  expect(await listCompletedTickets(viewer, teamId)).toEqual([]);
  await setupDb.insert(teamMemberships).values({ teamId, ...viewer, role: "member", leftAt: new Date() });
  expect(await listCompletedTickets(viewer, teamId)).toEqual([]);
  expect(await listCompletedTickets({ companyId: randomUUID(), employeeId: employeeA.id }, teamId)).toEqual([]);
});
