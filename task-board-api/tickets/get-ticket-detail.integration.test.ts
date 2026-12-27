import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect, vi } from "vitest";
import * as history from "./list-ticket-events";
import { editTicket } from "./edit-ticket";
import { addTicket } from "../test/ticket-change-test";
import { teamMemberships } from "../db/schema/teams";
import { ticketEvents, ticketAttachments } from "../db/schema/ticket-creation";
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
    canChangeStatus: false,
    canEdit: false,
    canArchive: false,
    assignment: { canClaim: false, canAssign: false, canReassign: false, canUnassign: false, options: [] },
    events: [],
  });
  expect(await getTicketDetail(viewer, teamId, unassignedId)).toMatchObject({
    id: unassignedId,
    assigneeEmployeeId: null,
    assigneeName: null,
    description: null,
    dueDate: null,
  });
});

dbTest("直接起票は起票者を表示し、別のチケットの操作や未知の操作を含めない", async ({ setupDb, board }) => {
  const { companyId, employeeA, developmentTeam } = board;
  const viewer = { companyId, employeeId: employeeA.id };
  const teamId = developmentTeam.id;
  const ticketId = randomUUID();
  const otherId = randomUUID();
  const occurredAt = new Date("2026-12-15T09:15:00Z");
  const common = { teamId, createdByEmployeeId: employeeA.id, approvalStatus: "not_required", workStatus: "todo" } as const;
  await setupDb.insert(tickets).values([
    { ...common, id: ticketId, title: "対象", ticketNo: 1 },
    { ...common, id: otherId, title: "別件", ticketNo: 2 },
  ]);
  const event = { actorEmployeeId: employeeA.id, ticketId, occurredAt };
  await setupDb.insert(ticketEvents).values([
    { ...event, eventType: "created", afterValues: { title: "非公開" } },
    { ...event, eventType: "unknown" },
    { ...event, eventType: "approved" },
    { ...event, eventType: "created", ticketId: otherId },
  ]);

  const detail = await getTicketDetail(viewer, teamId, ticketId);
  expect(detail?.events).toEqual([
    { eventType: "created", actorName: employeeA.fullName, occurredAt: occurredAt.toISOString() },
  ]);
});

dbTest("申請者・承認者にも承認の記録だけを返し、添付と履歴が重複しない", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam } = board;
  const teamId = developmentTeam.id;
  const ticketId = randomUUID();
  const occurredAt = new Date("2026-12-20T07:15:00Z");
  await setupDb.insert(teamMemberships).values({ companyId, teamId, employeeId: employeeB.id, role: "member" });
  await setupDb.insert(tickets).values({
    id: ticketId, teamId, ticketNo: 1, createdByEmployeeId: employeeB.id,
    title: "承認済み", approvalStatus: "approved", workStatus: "todo",
  });
  const request = { ticketId, actorEmployeeId: employeeB.id };
  const review = { ticketId, actorEmployeeId: employeeA.id };
  await setupDb.insert(ticketEvents).values([
    { ...request, eventType: "requested" },
    { ...review, eventType: "returned", reason: "非公開の理由" },
    { ...request, eventType: "resubmitted", beforeValues: { title: "非公開の旧版" } },
    { ...review, eventType: "approved", occurredAt, beforeValues: { title: "非公開の旧版" } },
  ]);
  await setupDb.insert(ticketAttachments).values(["a.txt", "b.txt"].map((fileName) => ({
    ticketId, fileName, uploadedByEmployeeId: employeeB.id,
    storageKey: randomUUID(), sizeBytes: 1, mediaType: "text/plain",
  })));

  for (const employeeId of [employeeA.id, employeeB.id]) {
    const detail = await getTicketDetail({ companyId, employeeId }, teamId, ticketId);
    expect(detail?.events).toEqual([
      { eventType: "approved", actorName: employeeA.fullName, occurredAt: occurredAt.toISOString() },
    ]);
    expect(detail?.attachments).toHaveLength(2);
    expect(JSON.stringify(detail)).not.toContain("非公開");
  }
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

  await setupDb.insert(ticketEvents).values([doneId, archivedId].flatMap((ticketId) =>
    ["requested", "approved"].map((eventType) => ({ ticketId, eventType, actorEmployeeId: employeeA.id })),
  ));
  for (const ticketId of [doneId, archivedId]) {
    const detail = await getTicketDetail(viewer, teamId, ticketId);
    expect(detail?.events.map((event) => event.eventType)).toEqual(["approved"]);
  }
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

dbTest("本体の取得後に別接続が編集しても、取得中の応答には次の履歴が混ざらない", async ({ setupDb, board }) => {
  const { companyId, employeeA, developmentTeam: { id: teamId } } = board;
  const employee = { companyId, employeeId: employeeA.id };
  const id = await addTicket(setupDb, teamId, employeeA, { title: "変更前" });
  const list = history.listTicketEvents;
  const spy = vi.spyOn(history, "listTicketEvents").mockImplementationOnce(async (...args) => {
    const expected = { title: "変更前", description: null, dueDate: null };
    expect(await editTicket(employee, teamId, id, {
      expected, changes: { ...expected, title: "変更後" },
    })).toBe("saved");
    return list(...args);
  });
  try {
    expect(await getTicketDetail(employee, teamId, id)).toMatchObject({ title: "変更前", events: [] });
    expect(await getTicketDetail(employee, teamId, id)).toMatchObject({
      title: "変更後", events: [{ eventType: "edited" }],
    });
  } finally {
    spy.mockRestore();
  }
});
