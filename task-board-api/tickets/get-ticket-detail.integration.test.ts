import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect } from "vitest";
import { teamMemberships } from "../db/schema/teams";
import { tickets } from "../db/schema/tickets";
import { dbTest } from "../test/board-db-test";
import { getTicketDetail } from "./get-ticket-detail";
import { listTicketsForBoard } from "./list-tickets-for-board";

dbTest("選んだ1件の説明・期限・担当者名を返し、未割当でも取得できる", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam } = board;
  const teamId = developmentTeam.id;
  const viewer = { companyId, employeeId: employeeB.id };
  await setupDb.insert(teamMemberships).values({ ...viewer, teamId, role: "member" });

  const assignedId = randomUUID();
  const unassignedId = randomUUID();
  const common = {
    teamId,
    createdByEmployeeId: employeeA.id,
    approvalStatus: "not_required",
    workStatus: "todo",
  } as const;

  await setupDb.insert(tickets).values([
    {
      ...common,
      id: assignedId,
      ticketNo: 1,
      title: "画面を設計する",
      description: "一覧と詳細を確認する",
      dueOn: "2026-12-31",
      assigneeEmployeeId: employeeA.id,
    },
    { ...common, id: unassignedId, ticketNo: 2, title: "手順をまとめる" },
  ]);

  expect(await getTicketDetail(viewer, teamId, assignedId)).toEqual({
    id: assignedId,
    ticketNo: 1,
    title: "画面を設計する",
    description: "一覧と詳細を確認する",
    workStatus: "todo",
    assigneeEmployeeId: employeeA.id,
    assigneeName: employeeA.fullName,
    dueDate: "2026-12-31",
    archivedAt: null,
    attachments: [],
  });
  expect(await getTicketDetail(viewer, teamId, unassignedId)).toMatchObject({
    id: unassignedId,
    assigneeEmployeeId: null,
    assigneeName: null,
    description: null,
    dueDate: null,
  });
});

dbTest("完了から14日経過・アーカイブ済みのチケットはボードから外れ、詳細は開ける", async ({ setupDb, board }) => {
  const { companyId, employeeA, developmentTeam } = board;
  const teamId = developmentTeam.id;
  const viewer = { companyId, employeeId: employeeA.id };
  const doneId = randomUUID();
  const archivedId = randomUUID();
  const archivedAt = new Date("2026-01-05T10:30:00.000Z");
  const common = { teamId, createdByEmployeeId: employeeA.id, approvalStatus: "approved" } as const;

  await setupDb.insert(tickets).values([
    {
      ...common,
      id: doneId,
      ticketNo: 1,
      title: "完了済み",
      workStatus: "done",
      completedAt: sql`now() - interval '14 days'`,
    },
    {
      ...common,
      id: archivedId,
      ticketNo: 2,
      title: "アーカイブ済み",
      workStatus: "in_progress",
      archivedAt,
    },
  ]);

  expect(await listTicketsForBoard(viewer, teamId)).toEqual([]);
  expect(await getTicketDetail(viewer, teamId, doneId)).toMatchObject({
    id: doneId, workStatus: "done", archivedAt: null,
  });
  expect(await getTicketDetail(viewer, teamId, archivedId)).toMatchObject({
    id: archivedId, workStatus: "in_progress", archivedAt: archivedAt.toISOString(),
  });
});

dbTest("申請者本人でも未承認の申請を通常のチケット詳細からは取得できない", async ({ setupDb, board }) => {
  const { companyId, employeeA, developmentTeam } = board;
  const teamId = developmentTeam.id;
  const viewer = { companyId, employeeId: employeeA.id };
  const statuses = ["pending", "returned", "withdrawn", "rejected"] as const;

  for (const [index, approvalStatus] of statuses.entries()) {
    const id = randomUUID();
    await setupDb.insert(tickets).values({
      id,
      teamId,
      createdByEmployeeId: employeeA.id,
      ticketNo: index + 1,
      title: "設計の申請",
      approvalStatus,
      workStatus: null,
    });
    expect(await getTicketDetail(viewer, teamId, id)).toBeNull();
  }
});

dbTest("未所属・脱退済み・他社・別チーム・存在しないID・形式不正を除外する", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam, salesTeam } = board;
  const teamId = developmentTeam.id;
  const viewer = { companyId, employeeId: employeeA.id };
  const other = { companyId, employeeId: employeeB.id };
  const id = randomUUID();

  await setupDb.insert(tickets).values({
    id, teamId, createdByEmployeeId: employeeA.id, ticketNo: 1,
    title: "開発チームのチケット", approvalStatus: "not_required", workStatus: "todo",
  });

  // 両チームに所属していても、チームIDとチケットIDの組み合わせは一致する必要がある。
  await setupDb.insert(teamMemberships).values({ ...viewer, teamId: salesTeam.id, role: "member" });
  expect(await getTicketDetail(viewer, salesTeam.id, id)).toBeNull();
  expect(await getTicketDetail({ ...viewer, companyId: randomUUID() }, teamId, id)).toBeNull();
  expect(await getTicketDetail(viewer, teamId, randomUUID())).toBeNull();
  expect(await getTicketDetail(viewer, teamId, "invalid")).toBeNull();
  expect(await getTicketDetail(viewer, "invalid", id)).toBeNull();

  // 所属行がない場合と、過去の所属行だけが残っている場合を分けて確認する。
  expect(await getTicketDetail(other, teamId, id)).toBeNull();
  await setupDb.insert(teamMemberships).values({
    ...other, teamId, role: "member",
    joinedAt: sql`now() - interval '30 days'`,
    leftAt: sql`now() - interval '1 day'`,
  });
  expect(await getTicketDetail(other, teamId, id)).toBeNull();
});
