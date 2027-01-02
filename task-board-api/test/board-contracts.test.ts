import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { readTeam, readTeams } from "@team-task-board/board-contracts/teams";
import {
  isArchiveChange,
  readArchivedTickets,
  isAssignmentChange,
  isStatusChange,
  readBoard,
  readCompletedTickets,
  readCreatedTicket,
  readTicketDetail,
  type TicketDetail,
} from "@team-task-board/board-contracts/tickets";
import { readRequests, readRequestDetail } from "@team-task-board/board-contracts/requests";
import { isTicketAttachmentList } from "@team-task-board/board-contracts/attachments";
import { buildBoardColumns } from "../tickets/build-board-columns";

const viewerEmployeeId = randomUUID();
const team = { teamId: randomUUID(), name: "開発チーム", role: "member" };
const permissions = { isCompanyAdmin: true, canCreateTeam: false };

test("一覧は所属0件でも権限を返し、詳細と同じ役割を受け付ける", () => {
  const leader = { ...team, teamId: randomUUID(), role: "leader" };
  expect(readTeam({ team })).toEqual(team);
  for (const teams of [[], [leader, team]]) {
    expect(readTeams({ viewerEmployeeId, teams, permissions })).toEqual({ viewerEmployeeId, teams, permissions });
  }
});

test("役割・ID・権限の形式が不正な場合は空の一覧として扱わない", () => {
  expect(() => readTeam({ team: { ...team, teamId: "invalid" } })).toThrow();
  expect(() => readTeams({ viewerEmployeeId, teams: [{ ...team, role: "owner" }], permissions })).toThrow();
  expect(() => readTeams({ viewerEmployeeId, teams: [] })).toThrow();
  expect(() => readTeams({ viewerEmployeeId, teams: [], permissions: { ...permissions, canCreateTeam: 1 } })).toThrow();
});

test("同じチームIDの重複を、役割や英字の大文字小文字が異なる場合も拒否する", () => {
  for (const duplicate of [team, { ...team, role: "leader" }, { ...team, teamId: team.teamId.toUpperCase() }]) {
    expect(() => readTeams({ viewerEmployeeId, teams: [team, duplicate], permissions })).toThrow();
  }
});

test("所属が0件でも本人を照合できない一覧を脱退の根拠にしない", () => {
  for (const id of [undefined, null, "invalid"]) {
    expect(() => readTeams({ viewerEmployeeId: id, teams: [], permissions })).toThrow();
  }
});

// ボードと完了済み一覧用のチーム情報。
test("完了済み一覧の0件と不正な応答を区別し、完了日時と重複も検査する", () => {
  const ticket = {
    id: randomUUID(), ticketNo: 1, workStatus: "done", title: "完了",
    completedAt: "2026-10-11T00:00:00.000Z", archivedAt: null,
    assigneeEmployeeId: null, assigneeName: null, dueDate: null,
  };
  const response = { team: { ...team, viewerEmployeeId }, tickets: [ticket] };
  expect(readCompletedTickets(response)).toEqual(response);
  expect(readCompletedTickets({ ...response, tickets: [] }).tickets).toEqual([]);
  expect(() => readCompletedTickets({ ...response, team })).toThrow();
  expect(() => readCompletedTickets({ ...response, tickets: [ticket, ticket] })).toThrow();
  for (const invalid of [
    { ticketNo: 0 }, { workStatus: "todo" }, { completedAt: null }, { completedAt: "2026-02-30T00:00:00.000Z" },
    { archivedAt: "invalid" }, { assigneeEmployeeId: "invalid" }, { dueDate: "2026-02-30" },
  ]) {
    expect(() => readCompletedTickets({ ...response, tickets: [{ ...ticket, ...invalid }] })).toThrow();
  }
});

const boardTeam = {
  ...team,
  viewerEmployeeId,
  ticketPermissions: {
    mode: "direct",
    canAssign: false,
  },
  // 割り振り権限がないため担当者候補は空。
  assigneeOptions: [],
} as const;

test("本人の社員IDがない応答やUUIDでない応答を拒否する", () => {
  const columns = buildBoardColumns([]);
  const withoutViewer = {
    ...team,
    ticketPermissions: boardTeam.ticketPermissions,
    assigneeOptions: [],
  };

  expect(() => readBoard({ sortOrder: "newest_first", team: withoutViewer, columns })).toThrow("社員ID");
  for (const invalidId of [null, "invalid", 123]) {
    expect(() => readBoard({
      team: { ...boardTeam, viewerEmployeeId: invalidId },
      sortOrder: "newest_first",
      columns,
    })).toThrow("社員ID");
  }
});

// 起票権限の項目が抜けた応答は受け付けない。
test("ボードの応答に起票権限がなければエラーになる", () => {
  const columns = buildBoardColumns([]);

  expect(() => readBoard({
    team: { ...team, viewerEmployeeId, assigneeOptions: [] },
    sortOrder: "newest_first",
    columns,
  })).toThrow("起票権限");
});

// 割り振り権限がある人の応答を使って、候補そのものの形式を確認する。
const assignableTeam = {
  ...team,
  viewerEmployeeId,
  ticketPermissions: { mode: "direct", canAssign: true },
} as const;
const candidate = { employeeId: randomUUID(), fullName: "テスト社員" };

test("直接起票と割り振りができる場合は担当者候補を受け取れる", () => {
  const board = readBoard({
    team: { ...assignableTeam, assigneeOptions: [candidate] },
    sortOrder: "newest_first",
    columns: buildBoardColumns([]),
  });

  expect(board.team.viewerEmployeeId).toBe(viewerEmployeeId);
  expect(board.team.assigneeOptions).toEqual([candidate]);
});

test("担当者候補がない応答や配列以外の値を拒否する", () => {
  const columns = buildBoardColumns([]);
  expect(() => readBoard({ sortOrder: "newest_first", team: assignableTeam, columns })).toThrow("担当者候補");
  expect(() => readBoard({
    team: { ...assignableTeam, assigneeOptions: candidate },
    sortOrder: "newest_first",
    columns,
  })).toThrow("担当者候補");
});

test("2人目の社員IDや氏名の形式が不正でも拒否する", () => {
  for (const invalid of [
    { ...candidate, employeeId: "invalid" },
    { ...candidate, fullName: null },
  ]) {
    expect(() => readBoard({
      team: { ...assignableTeam, assigneeOptions: [candidate, invalid] },
      sortOrder: "newest_first",
      columns: buildBoardColumns([]),
    })).toThrow("担当者候補");
  }
});

test("割り振り権限がないのに候補が入っている応答を拒否する", () => {
  expect(() => readBoard({
    team: { ...boardTeam, assigneeOptions: [candidate] },
    sortOrder: "newest_first",
    columns: buildBoardColumns([]),
  })).toThrow("担当者候補");
});

// ボードの列と表示順を確認する。
test("列の表示順を決めるのはボードAPI。応答の読み取りでは並べ替えない", () => {

  // 空の3列を作成し、順番を逆にする。
  const columns = buildBoardColumns([]).reverse();

  // APIから受け取った列の順番を維持できるか確認する。
  expect(readBoard({
    team: boardTeam,
    sortOrder: "newest_first",
    columns,
  })).toEqual({
    team: boardTeam,
    sortOrder: "newest_first",
    columns,
  });

  // columnsが存在しない場合。
  expect(() => readBoard({
    team: boardTeam,
    tickets: [],
  })).toThrow();

  // 列が不足している場合。
  expect(() => readBoard({
    team: boardTeam,
    sortOrder: "newest_first",
    columns: columns.slice(1),
  })).toThrow();

  // 同じ列が重複している場合。
  expect(() => readBoard({
    team: boardTeam,
    sortOrder: "newest_first",
    columns: [columns[0], columns[0], columns[2]],
  })).toThrow();
});

// チケットのデータ形式を確認する。
test("担当者が未割当でも受け取れる。列違いや不正なカードは拒否する", () => {

  // テスト用のチケットを作成する。
  const ticket = {
    id: randomUUID(),
    title: "仕様確認",
    workStatus: "todo",
    assigneeEmployeeId: null,
    assigneeName: null,
    dueDate: null,
    canChangeStatus: false,
    hasAttachments: false,
  } as const;

  // チケットをボードの列に振り分ける。
  const columns = buildBoardColumns([ticket]);

  // 正常なデータを受け取れることを確認する。
  expect(readBoard({
    team: boardTeam,
    sortOrder: "newest_first",
    columns,
  })).toEqual({
    team: boardTeam,
    sortOrder: "newest_first",
    columns,
  });

  // 各項目を不正な値に変更してチェックする。
  for (const change of [
    { id: 1 },
    { workStatus: "done" },
    { assigneeName: false },
    { dueDate: 10 },
    // 文字列の "false" は真偽値ではないため拒否する。
    { hasAttachments: "false" },
    { canChangeStatus: "true" },
    { canChangeStatus: undefined },
  ]) {

    const invalid = {
      ...columns[0],
      tickets: [{ ...ticket, ...change }],
    };

    // 不正なチケットが含まれていればエラーになる。
    expect(() => readBoard({
      team: boardTeam,
      sortOrder: "newest_first",
      columns: [invalid, ...columns.slice(1)],
    })).toThrow();
  }
});

test("起票結果は承認不要・未着手または承認待ち・フェーズなしの組み合わせを受け取る", () => {
  const direct = { id: randomUUID(), ticketNo: 1, approvalStatus: "not_required", workStatus: "todo" };
  const request = { ...direct, approvalStatus: "pending", workStatus: null };
  expect(readCreatedTicket({ ticket: direct })).toEqual(direct);
  expect(readCreatedTicket({ ticket: request })).toEqual(request);

  for (const invalid of [
    { ...direct, id: "invalid" },
    { ...direct, ticketNo: 0 },
    { ...direct, workStatus: null },
    { ...request, workStatus: "todo" },
    { ...request, approvalStatus: "approved" },
  ]) {
    expect(() => readCreatedTicket({ ticket: invalid })).toThrow();
  }
  expect(() => readCreatedTicket(null)).toThrow();
});

// 詳細画面はカードの添付フラグを使わず、説明やチケット番号を受け取る。
const detail: TicketDetail = {
  id: randomUUID(),
  ticketNo: 12,
  title: "画面を確認する",
  workStatus: "in_progress",
  description: null,
  assigneeEmployeeId: null,
  assigneeName: null,
  dueDate: null,
  archivedAt: null,
  attachments: [],
  canChangeStatus: false,
  canEdit: false,
  canArchive: false,
  assignment: { canClaim: false, canAssign: false, canReassign: false, canUnassign: false, options: [] },
  events: [],
};

test("アーカイブ・解除は対象の状態と操作を照合し、クライアントの権限指定を拒否する", () => {
  const date = "2026-12-25T02:00:00.000Z";
  expect(isArchiveChange({ action: "archive", expectedArchivedAt: null })).toBe(true);
  expect(isArchiveChange({ action: "restore", expectedArchivedAt: date })).toBe(true);
  for (const invalid of [
    null, { action: "archive" }, { action: "archive", expectedArchivedAt: date },
    { action: "restore", expectedArchivedAt: null }, { action: "restore", expectedArchivedAt: "invalid" },
    { action: "archive", expectedArchivedAt: null, canArchive: true },
  ]) expect(isArchiveChange(invalid)).toBe(false);
  for (const invalid of [
    { canArchive: undefined }, { canArchive: "true" }, { archivedAt: "invalid" },
    { archivedAt: date, assignment: { ...detail.assignment, canClaim: true } },
  ]) expect(() => readTicketDetail({ ticket: { ...detail, ...invalid } })).toThrow();
});

test("アーカイブ一覧は全ステータスと0件に対応し、不正な日時・重複・未アーカイブを拒否する", () => {
  const ticket = {
    id: randomUUID(), ticketNo: 9, workStatus: "todo", title: "旧版",
    archivedAt: "2026-12-25T02:00:00.000Z", assigneeEmployeeId: null, assigneeName: null, dueDate: null,
  };
  const read = (tickets: unknown) => readArchivedTickets({ team: { ...team, viewerEmployeeId }, tickets });
  expect(read([]).tickets).toEqual([]);
  for (const workStatus of ["todo", "in_progress", "done"]) {
    expect(read([{ ...ticket, workStatus }]).tickets[0].workStatus).toBe(workStatus);
  }
  for (const invalid of [{ archivedAt: null }, { archivedAt: "invalid" }, { completedAt: null }, { ticketNo: -1 }, { workStatus: null }]) {
    expect(() => read([{ ...ticket, ...invalid }])).toThrow();
  }
  expect(() => read([ticket, ticket])).toThrow();
  expect(() => readArchivedTickets({ team, tickets: [] })).toThrow();
});

test("詳細は未割当・説明なしでも取得でき、説明の改行も保持する", () => {
  expect(readTicketDetail({ ticket: detail })).toEqual(detail);

  const withDescription = { ...detail, description: "確認事項\n・担当者と期限" };
  expect(readTicketDetail({ ticket: withDescription })).toEqual(withDescription);
});

test("詳細は添付一覧を必須とし、欠落・重複・不正な添付や保存先キーを拒否する", () => {
  const file = {
    id: randomUUID(), fileName: "仕様書.pdf", sizeBytes: 0,
    canDelete: false, uploaderName: null, uploadedAt: "2026-12-27T02:30:00.000Z",
  };
  const read = (attachments: unknown) => readTicketDetail({ ticket: { ...detail, attachments } });
  expect(read([file]).attachments).toEqual([file]);
  for (const invalid of [
    undefined, null, [null], [file, file],
    Array.from({ length: 6 }, () => ({ ...file, id: randomUUID() })),
    [{ ...file, id: "invalid" }], [{ ...file, sizeBytes: -1 }], [{ ...file, sizeBytes: 10_000_001 }],
    [{ ...file, fileName: "../資料.txt" }], [{ ...file, uploadedAt: "invalid" }],
    [{ ...file, canDelete: undefined }], [{ ...file, canDelete: "true" }],
    [{ ...file, uploadedByEmployeeId: randomUUID() }],
    [{ ...file, uploaderName: 1 }], [{ ...file, storageKey: randomUUID() }],
  ]) {
    expect(() => read(invalid)).toThrow();
  }
});

test("変更履歴は直接起票と承認を受け取り、非公開の履歴や余分な項目を拒否する", () => {
  const event = { eventType: "created", actorName: "起票者", occurredAt: "2026-12-27T04:00:00.000Z" };
  const read = (events: unknown) => readTicketDetail({ ticket: { ...detail, events } });
  expect(read([event]).events).toEqual([event]);
  for (const eventType of ["attachment_added", "attachment_deleted", "archived", "unarchived"]) {
    expect(read([{ ...event, eventType }]).events).toHaveLength(1);
    expect(() => read([{ ...event, eventType, storageKey: randomUUID() }])).toThrow();
  }
  expect(read([{ ...event, eventType: "approved", actorName: null }]).events).toHaveLength(1);
  for (const invalid of [
    undefined, null, event, [null], [{ ...event, eventType: "requested" }],
    [{ ...event, eventType: "unknown" }], [{ ...event, actorName: 1 }],
    [{ ...event, occurredAt: "2026-02-30T01:00:00.000Z" }], [{ ...event, occurredAt: null }],
    [{ ...event, reason: "非公開" }], [{ ...event, beforeValues: {} }], [{ ...event, afterValues: {} }],
  ]) {
    expect(() => read(invalid)).toThrow();
  }
});

test("担当変更は元の担当と変更先だけを必須とし、不正な権限や候補を拒否する", () => {
  const id = randomUUID();
  const change = { expectedAssigneeEmployeeId: null, assigneeEmployeeId: id };
  expect(isAssignmentChange(change)).toBe(true);
  for (const invalid of [
    null, { assigneeEmployeeId: id }, { ...change, expectedAssigneeEmployeeId: id },
    { ...change, assigneeEmployeeId: "invalid" }, { ...change, workStatus: "done" },
  ]) expect(isAssignmentChange(invalid)).toBe(false);

  const options = [{ employeeId: id, fullName: "担当者" }];
  const assignment = { ...detail.assignment, canAssign: true, options };
  const read = (value: unknown) => readTicketDetail({ ticket: { ...detail, assignment: value } });
  expect(read(assignment).assignment).toEqual(assignment);
  for (const invalid of [
    undefined, null, { ...assignment, canAssign: false }, { ...assignment, canClaim: 1 },
    { ...assignment, canReassign: true }, { ...assignment, options: [{}] },
    { ...assignment, options: [...options, ...options] },
  ]) expect(() => read(invalid)).toThrow();
});

test("担当履歴では変更前後の氏名だけを追加し、余分な情報や矛盾する未割当を拒否する", () => {
  const event = {
    eventType: "claimed", actorName: "社員A", occurredAt: "2026-12-27T04:00:00.000Z",
    beforeAssigneeName: null, afterAssigneeName: "社員A",
  };
  const read = (value: unknown) => readTicketDetail({ ticket: { ...detail, events: [value] } });
  expect(read(event).events).toEqual([event]);
  for (const invalid of [
    { reason: "非公開" }, { beforeValues: {} }, { eventType: "approved" },
    { eventType: "reassigned" }, { afterAssigneeName: null }, { beforeAssigneeName: "担当者" },
  ]) expect(() => read({ ...event, ...invalid })).toThrow();
});

test("編集権限と履歴の変更項目だけを受け取り、旧本文や不明な項目を拒否する", () => {
  const event = {
    eventType: "edited", actorName: "編集者", occurredAt: "2026-12-27T04:00:00.000Z", fields: ["title", "dueDate"],
  };
  const read = (changes: object) => readTicketDetail({ ticket: { ...detail, canEdit: true, events: [event], ...changes } });
  expect(read({}).events).toEqual([event]);
  for (const canEdit of [undefined, "true", null, 1]) expect(() => read({ canEdit })).toThrow();
  expect(() => read({ archivedAt: event.occurredAt })).toThrow();
  for (const diff of [
    { fields: [] }, { fields: ["title", "title"] }, { fields: ["reason"] }, { fields: null },
    { eventType: "resubmitted" }, { beforeValues: { description: "非公開" } },
  ]) expect(() => read({ events: [{ ...event, ...diff }] })).toThrow();
});

test("ステータス変更は現在の列・担当・別の移動先が必須。余分な更新項目は拒否する", () => {
  const move = { expectedWorkStatus: "todo", expectedAssigneeEmployeeId: null, workStatus: "done" };
  expect(isStatusChange(move)).toBe(true);
  expect(isStatusChange({ ...move, expectedAssigneeEmployeeId: randomUUID() })).toBe(true);
  for (const change of [
    { expectedAssigneeEmployeeId: "invalid" }, { expectedWorkStatus: "done" },
    { workStatus: "unknown" }, { workStatus: null }, { expectedWorkStatus: undefined },
    { completedAt: "2026-12-31" }, { assigneeEmployeeId: randomUUID() },
  ]) expect(isStatusChange({ ...move, ...change })).toBe(false);
  expect(isStatusChange({ expectedWorkStatus: "todo", workStatus: "done" })).toBe(false);
});

test("詳細はステータス変更の可否と正しい変更前後だけを受け取る", () => {
  const event = {
    eventType: "status_changed", actorName: "担当者", occurredAt: "2026-12-27T04:00:00.000Z",
    beforeWorkStatus: "todo", afterWorkStatus: "in_progress",
  };
  const read = (change: object) => readTicketDetail({
    ticket: { ...detail, canChangeStatus: true, events: [event], ...change },
  });
  expect(read({}).events).toEqual([event]);
  for (const canChangeStatus of [undefined, "false", 0, null]) {
    expect(() => read({ canChangeStatus })).toThrow();
  }
  expect(() => read({ archivedAt: event.occurredAt })).toThrow();
  for (const diff of [
    { afterWorkStatus: "todo" }, { beforeWorkStatus: null }, { afterWorkStatus: "other" },
    { reason: "非公開" }, { beforeValues: { title: "非公開" } },
  ]) expect(() => read({ events: [{ ...event, ...diff }] })).toThrow();
});

test("詳細の項目不足や不正な番号・フェーズ・説明を拒否する", () => {
  expect(() => readTicketDetail(null)).toThrow();
  expect(() => readTicketDetail(detail)).toThrow();
  for (const change of [
    { id: "invalid" },
    { ticketNo: 0 },
    { ticketNo: 1.5 },
    { workStatus: null },
    { workStatus: "pending" },
    { description: undefined },
    { description: 123 },
    { dueDate: "2027-02-29" },
    { archivedAt: false },
  ]) {
    expect(() => readTicketDetail({ ticket: { ...detail, ...change } })).toThrow();
  }
});

test("同じ列・別の列の重複IDを拒否する", () => {
  const ticket = {
    id: randomUUID(), title: "確認", workStatus: "todo" as const,
    canChangeStatus: true, hasAttachments: false, assigneeEmployeeId: null, assigneeName: null, dueDate: null,
  };
  for (const workStatus of ["todo", "done"] as const) {
    const columns = buildBoardColumns([ticket, { ...ticket, workStatus }]);
    expect(() => readBoard({ sortOrder: "newest_first", team: boardTeam, columns })).toThrow("重複");
  }
});

test("並び順を省略したボードや未知の並び順は表示しない", () => {
  const board = { team: boardTeam, columns: buildBoardColumns([]) };
  expect(() => readBoard(board)).toThrow();
  for (const sortOrder of [null, "newest", "DUE_SOONEST", ["oldest_first"], 1]) {
    expect(() => readBoard({ ...board, sortOrder })).toThrow();
  }
  for (const sortOrder of ["newest_first", "oldest_first", "due_soonest"]) {
    expect(readBoard({ ...board, sortOrder }).sortOrder).toBe(sortOrder);
  }
});

test("一覧、担当候補、添付で同じ内部IDの表記違いを拒否し、同名の別IDを許可する", () => {
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const time = "2027-01-01T02:00:00.000Z";
  const team = { ...boardTeam, role: "leader", ticketPermissions: { mode: "direct", canAssign: true } };
  const item = { id, ticketNo: 1, title: "同名", assigneeEmployeeId: null, assigneeName: null, dueDate: null, workStatus: "done", archivedAt: null };
  const request = { id, title: "同名", ticketNo: 1, status: "pending", applicantName: "社員", applicantActive: true, mine: false, createdAt: time };
  const file = { id, fileName: "sample.txt", sizeBytes: 3, uploaderName: "社員", uploadedAt: time, canDelete: false };
  const detail = (options: unknown[], current: string | null = null) => readTicketDetail({ ticket: {
    ...item, description: null, canEdit: true, canArchive: true, canChangeStatus: true,
    assigneeEmployeeId: current, assigneeName: current ? "社員" : null, events: [], attachments: [],
    assignment: { options, canAssign: !current, canClaim: !current, canReassign: !!current, canUnassign: !!current },
  } });
  for (const other of [randomUUID(), id.toUpperCase(), id]) {
    const duplicate = id === other.toLowerCase();
    const pair = <T extends { id: string }>(row: T) => [row, { ...row, id: other }];
    const options = [id, other].map(employeeId => ({ employeeId, fullName: "社員" }));
    const reads = [
      () => readCompletedTickets({ team, tickets: pair({ ...item, completedAt: time }) }),
      () => readArchivedTickets({ team, tickets: pair({ ...item, archivedAt: time }) }),
      () => readBoard({ sortOrder: "newest_first", team: { ...team, assigneeOptions: options }, columns: buildBoardColumns([]) }),
      () => detail(options),
      () => detail([options[0]], other),
      () => readRequests({ team, canReview: true, requests: pair(request) }),
      () => readRequestDetail({ request: { ...request, canReview: true, version: "1234567890123456",
        description: null, dueDate: null, attachments: [], events: [], assigneeOptions: options } }, id),
    ];
    for (const read of reads) {
      if (duplicate) expect.soft(read).toThrow();
      else expect(read).not.toThrow();
    }
    expect.soft(isTicketAttachmentList(pair(file))).toBe(!duplicate);
  }
});
