import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, expect, vi } from "vitest";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { openTestSetupDb } from "@team-task-board/db-client/testing";
import { POST } from "../app/api/teams/[teamId]/tickets/route";
import { teams, teamMemberships } from "../db/schema/teams";
import { ticketAttachments, ticketEvents, teamMemberPermissions } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { dbTest } from "../test/board-db-test";
import { getTicketPermissions } from "../teams/get-ticket-permissions";
import { createTicket } from "./create-ticket";
import { listTicketsForBoard } from "./list-tickets-for-board";
import { buildBoardColumns } from "./build-board-columns";
import type { TicketInput } from "./validate-ticket";

// board-db-test.ts が毎回、新しい会社・社員AとB・開発チームなどを用意する。
// 社員Aは開発チームのリーダー。社員Bは初期状態では未所属。
type SetupDb = Awaited<ReturnType<typeof openTestSetupDb>>;
type Employee = { companyId: string; id: string };

// 共通基盤へのHTTP通信だけをテスト用に置き換える。
// Cookieの読み取り、権限判定、登録、ボード検索は実際のコードを使う。
function login(employee: Employee, isCompanyAdmin = false) {
  const viewer = { companyId: employee.companyId, employeeId: employee.id, isCompanyAdmin };
  vi.stubEnv("PLATFORM_API_ORIGIN", "http://platform-api:3000");
  vi.stubGlobal("fetch", async () => Response.json({ viewer }));
  return viewer;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// ブラウザが送るのと同じ形式のFormDataを用意し、起票APIに渡す。
async function postTicket(
  teamId: string,
  options: { key?: string; assignee?: string; file?: File; title?: string; expectedMode?: "direct" | "request" } = {},
) {
  const form = new FormData();
  form.set("title", options.title ?? "テスト起票");
  if (options.assignee) form.set("assigneeEmployeeId", options.assignee);
  if (options.expectedMode) form.set("expectedMode", options.expectedMode);
  if (options.file) form.append("attachments", options.file);

  const request = new NextRequest(`http://board/api/teams/${teamId}/tickets`, {
    method: "POST",
    headers: { Cookie: "task_board_employee_session=sample", "Idempotency-Key": options.key ?? randomUUID() },
    body: form,
  });

  return POST(request, { params: Promise.resolve({ teamId }) });
}

// 指定された起票ルールのチームを作り、Aをリーダー、Bをメンバーにする。
async function addTeam(
  db: SetupDb,
  leader: Employee,
  member: Employee,
  creationMode: "selected_direct" | "approval_required",
) {
  const teamId = randomUUID();
  const companyId = leader.companyId;

  await db.insert(teams).values({ id: teamId, companyId, name: "検証チーム", creationMode });
  await db.insert(teamMemberships).values([
    { teamId, companyId, employeeId: leader.id, role: "leader" },
    { teamId, companyId, employeeId: member.id, role: "member" },
  ]);
  return teamId;
}

// 登録を拒否した場合は、番号とチケットがどちらも変わっていないことを確認する。
async function expectNoTicket(db: SetupDb, teamId: string) {
  const [team] = await db.select().from(teams).where(eq(teams.id, teamId));
  expect(team.lastTicketNo).toBe(0);
  expect(await db.select().from(tickets).where(eq(tickets.teamId, teamId))).toEqual([]);
}

// 登録直前の権限変更や保存エラーを再現するときだけ、createTicketを直接呼ぶ。
const input: TicketInput = {
  title: "テスト起票",
  description: null,
  dueOn: null,
  assigneeEmployeeId: null,
  attachments: [],
};

// 1. 直接起票したら未着手に表示し、担当者を省略した場合は未割当にする。
dbTest("直接起票は未着手・未割当で登録し、履歴を残す", async ({ board, setupDb }) => {
  const viewer = login(board.employeeA);
  const teamId = board.developmentTeam.id;

  const response = await postTicket(teamId, { expectedMode: "direct" });
  expect(response.status).toBe(201);
  const { ticket } = await response.json();
  expect(ticket).toMatchObject({ ticketNo: 1, approvalStatus: "not_required", workStatus: "todo" });

  const columns = buildBoardColumns(await listTicketsForBoard(viewer, teamId));
  const todo = columns.find((column) => column.workStatus === "todo");
  expect(todo?.tickets).toMatchObject([{ id: ticket.id, assigneeEmployeeId: null }]);

  const history = await setupDb.select().from(ticketEvents).where(eq(ticketEvents.ticketId, ticket.id));
  expect(history).toMatchObject([{ eventType: "created", actorEmployeeId: viewer.employeeId }]);
});

// 2. 起票申請は承認待ちで保存する。まだボードには載せない。
dbTest("起票申請は承認待ちで保存し、ボードに表示しない", async ({ board, setupDb }) => {
  const teamId = await addTeam(setupDb, board.employeeA, board.employeeB, "approval_required");
  const viewer = login(board.employeeB);

  const response = await postTicket(teamId, { expectedMode: "request" });
  expect(response.status).toBe(201);
  const { ticket } = await response.json();
  expect(ticket).toMatchObject({ approvalStatus: "pending", workStatus: null });

  const [saved] = await setupDb.select().from(tickets).where(eq(tickets.id, ticket.id));
  expect(saved).toMatchObject({ approvalStatus: "pending", workStatus: null });
  expect(await listTicketsForBoard(viewer, teamId)).toEqual([]);

  const history = await setupDb.select().from(ticketEvents).where(eq(ticketEvents.ticketId, ticket.id));
  expect(history).toMatchObject([{ eventType: "requested", actorEmployeeId: viewer.employeeId }]);
});

// 3. 会社や所属の条件を満たさないときは、チームの存在を明かさない。
dbTest("他社・未所属・脱退済みは404を返し、採番しない", async ({ board, setupDb }) => {
  const teamId = board.developmentTeam.id;

  login({ ...board.employeeA, companyId: randomUUID() });
  expect((await postTicket(teamId)).status).toBe(404);

  login(board.employeeB);
  expect((await postTicket(teamId)).status).toBe(404);

  await setupDb.insert(teamMemberships).values({
    companyId: board.companyId,
    teamId,
    employeeId: board.employeeB.id,
    role: "member",
    leftAt: new Date(),
  });
  expect((await postTicket(teamId)).status).toBe(404);
  await expectNoTicket(setupDb, teamId);
});

// 4. 会社管理者でも、チーム内での起票と割り振りにはそれぞれの権限が必要。
dbTest("直接起票・割り振り・担当者の所属を区別する", async ({ board, setupDb }) => {
  const teamId = await addTeam(setupDb, board.employeeA, board.employeeB, "selected_direct");
  const viewer = login(board.employeeB, true);
  const member = { teamId, employeeId: viewer.employeeId };

  expect((await postTicket(teamId)).status).toBe(403);

  await setupDb.insert(teamMemberPermissions).values({ ...member, permissionCode: "create_direct" });
  expect((await postTicket(teamId, { assignee: board.employeeA.id })).status).toBe(403);

  await setupDb.insert(teamMemberPermissions).values({ ...member, permissionCode: "assign" });
  expect((await postTicket(teamId, { assignee: randomUUID() })).status).toBe(400);
  await expectNoTicket(setupDb, teamId);

  const response = await postTicket(teamId, { assignee: board.employeeA.id });
  expect(response.status).toBe(201);
  const [saved] = await setupDb.select().from(tickets).where(eq(tickets.teamId, teamId));
  expect(saved.assigneeEmployeeId).toBe(board.employeeA.id);
});

// 5. 最初の判定から保存までの間に起票権限が取り消された場合。
dbTest("権限を取り消されたら保存直前の再確認で中止する", async ({ board, setupDb }) => {
  const teamId = await addTeam(setupDb, board.employeeA, board.employeeB, "selected_direct");
  const employee: EmployeeIdentity = { companyId: board.companyId, employeeId: board.employeeB.id };

  await setupDb.insert(teamMemberPermissions).values({
    teamId, employeeId: employee.employeeId, permissionCode: "create_direct",
  });
  const initial = await getTicketPermissions(employee, teamId);
  if (initial?.mode !== "direct") throw new Error("テストの初期権限が違います。");

  await setupDb.delete(teamMemberPermissions).where(eq(teamMemberPermissions.teamId, teamId));

  const result = await createTicket(employee, teamId, input, initial);
  expect(result).toMatchObject({ ok: false, status: 403 });
  await expectNoTicket(setupDb, teamId);
});

// 6. 同じチームで6件を一度に送る。リクエストの完了順は問わない。
dbTest("同時起票でも番号は1から6まで重複せず、履歴も6件残る", async ({ board, setupDb }) => {
  login(board.employeeA);
  const teamId = board.developmentTeam.id;

  const responses = await Promise.all(
    Array.from({ length: 6 }, (_, i) => postTicket(teamId, { title: `同時起票${i + 1}` })),
  );
  for (const response of responses) expect(response.status).toBe(201);

  const rows = await setupDb.select({ no: tickets.ticketNo })
    .from(tickets)
    .innerJoin(ticketEvents, eq(ticketEvents.ticketId, tickets.id))
    .where(eq(tickets.teamId, teamId))
    .orderBy(tickets.ticketNo);
  expect(rows.map((row) => row.no)).toEqual([1, 2, 3, 4, 5, 6]);

  const [team] = await setupDb.select().from(teams).where(eq(teams.id, teamId));
  expect(team.lastTicketNo).toBe(6);
});

// 7. 添付先はテスト専用の一時フォルダ。実際の保管先には触れない。
dbTest("添付先が未設定なら保存せず、設定後はDBとファイルの両方に保存する", async ({ board, setupDb }) => {
  login(board.employeeA);
  const teamId = board.developmentTeam.id;
  const file = new File(["添付の中身"], "sample.txt");

  vi.stubEnv("TICKET_ATTACHMENT_DIR", undefined);
  expect((await postTicket(teamId, { file })).status).toBe(503);
  await expectNoTicket(setupDb, teamId);

  const folder = await mkdtemp(join(tmpdir(), "ttb-test-"));
  try {
    vi.stubEnv("TICKET_ATTACHMENT_DIR", folder);
    const response = await postTicket(teamId, { file });
    expect(response.status).toBe(201);
    const { ticket } = await response.json();

    const [record] = await setupDb.select().from(ticketAttachments)
      .where(eq(ticketAttachments.ticketId, ticket.id));
    expect(record.fileName).toBe("sample.txt");
    expect(await readFile(join(folder, record.storageKey), "utf8")).toBe("添付の中身");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

// 8. 2件目の読み取りをわざと失敗させ、1件目のファイルも取り消されるか調べる。
dbTest("添付失敗時はチケット・履歴・採番・ファイルを取り消す", async ({ board, setupDb }) => {
  const employee = login(board.employeeA);
  const teamId = board.developmentTeam.id;
  const folder = await mkdtemp(join(tmpdir(), "ttb-failure-"));
  try {
    vi.stubEnv("TICKET_ATTACHMENT_DIR", folder);
    const first = new File(["1件目"], "first.txt");
    const second = new File(["2件目"], "second.txt");
    vi.spyOn(second, "arrayBuffer").mockRejectedValueOnce(new Error("読み取り失敗"));
    const attachments = [first, second].map((file) => ({ file, mediaType: "text/plain" }));

    await expect(createTicket(employee, teamId, { ...input, attachments }, {
      mode: "direct", canAssign: true,
    })).rejects.toThrow("読み取り失敗");

    await expectNoTicket(setupDb, teamId);
    expect(await readdir(folder)).toEqual([]);
    const response = await postTicket(teamId);
    expect(response.status).toBe(201);
    expect((await response.json()).ticket.ticketNo).toBe(1);
  } finally {
    await rm(folder, { recursive: true, force: true });
    vi.restoreAllMocks();
  }
});

// 9. 直接起票できた社員が保存直前に申請制へ変わった場合、勝手に申請に切り替えない。
dbTest("起票方法が途中で変わったら409で中止する", async ({ board, setupDb }) => {
  const teamId = await addTeam(setupDb, board.employeeA, board.employeeB, "approval_required");
  const employee = login(board.employeeB);

  await setupDb.insert(teamMemberPermissions).values({
    teamId, employeeId: employee.employeeId, permissionCode: "create_direct",
  });
  const initial = await getTicketPermissions(employee, teamId);
  if (initial?.mode !== "direct") throw new Error("テストの初期権限が違います。");

  await setupDb.delete(teamMemberPermissions).where(eq(teamMemberPermissions.teamId, teamId));
  const result = await createTicket(employee, teamId, input, initial);

  expect(result).toMatchObject({ ok: false, status: 409 });
  await expectNoTicket(setupDb, teamId);
});

// 10. 画面を開いてからPOSTが届くまでに起票権限が変わった場合。
dbTest("表示時の申請と直接起票を勝手に切り替えず、両方向で409にする", async ({ board, setupDb }) => {
  const teamId = await addTeam(setupDb, board.employeeA, board.employeeB, "approval_required");
  login(board.employeeB);
  const toRequest = await postTicket(teamId, { expectedMode: "direct" });
  expect(toRequest.status).toBe(409);
  await expectNoTicket(setupDb, teamId);

  // 申請制のチームでも、個別権限を付与された社員は直接起票に変わる。
  await setupDb.insert(teamMemberPermissions).values({
    teamId, employeeId: board.employeeB.id, permissionCode: "create_direct",
  });
  const toDirect = await postTicket(teamId, { expectedMode: "request" });
  expect(toDirect.status).toBe(409);
  await expectNoTicket(setupDb, teamId);
});

dbTest("同じ起票を同時送信・再送しても採番と添付は1回。入力やファイルが異なる再利用は拒否", async ({ board, setupDb, folder }) => {
  const { employeeA, developmentTeam: { id: teamId } } = board;
  login(employeeA);
  const key = randomUUID();
  const send = (text = "初版") => postTicket(teamId, { key, file: new File([text], "資料.txt") });
  const responses = await Promise.all([send(), send()]);
  responses.push(await send());
  const results = await Promise.all(responses.map(r => r.json()));
  expect(responses.map(r => r.status)).toEqual([201, 201, 201]);
  expect(results[1]).toEqual(results[0]);
  expect(results[2]).toEqual(results[0]);
  expect(responses.filter(r => r.headers.get("Idempotency-Replayed") === "true")).toHaveLength(2);
  expect((await send("別版")).status).toBe(409);
  expect((await postTicket(teamId, { key, title: "別の起票" })).status).toBe(409);
  expect((await postTicket(teamId, { key: "invalid" })).status).toBe(400);
  expect(await readdir(folder)).toHaveLength(1);
  const rows = await setupDb.select().from(tickets).where(eq(tickets.teamId, teamId));
  expect(rows).toHaveLength(1);
  expect((await postTicket(teamId)).status).toBe(201);
  const [team] = await setupDb.select().from(teams).where(eq(teams.id, teamId));
  expect(team.lastTicketNo).toBe(2);
});

dbTest("起票申請の再送も同じチケットに戻る", async ({ board, setupDb }) => {
  const teamId = await addTeam(setupDb, board.employeeA, board.employeeB, "approval_required");
  login(board.employeeB);
  const key = randomUUID();
  const initial = await postTicket(teamId, { key });
  expect(initial.status).toBe(201);
  expect(await (await postTicket(teamId, { key })).json()).toEqual(await initial.json());
});
