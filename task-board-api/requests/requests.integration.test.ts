import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
import { readRequestDetail, readRequests, isDecision } from "@team-task-board/board-contracts/requests";
import { GET as list } from "../app/api/teams/[teamId]/requests/route";
import { GET, PATCH } from "../app/api/teams/[teamId]/requests/[ticketId]/route";
import { POST } from "../app/api/teams/[teamId]/requests/[ticketId]/resubmit/route";
import { GET as download } from "../app/api/teams/[teamId]/requests/[ticketId]/attachments/[attachmentId]/route";
import { teamMemberships, teams } from "../db/schema/teams";
import { teamMemberPermissions, ticketEvents } from "../db/schema/ticket-creation";
import { editTicket } from "../tickets/edit-ticket";
import { dbTest } from "../test/board-db-test";
import { addTicket, login } from "../test/ticket-change-test";
import { getTicketDetail } from "../tickets/get-ticket-detail";
import { getTicketAttachment } from "../tickets/get-ticket-attachment";
import { listTicketsForBoard } from "../tickets/list-tickets-for-board";
import { createTicket } from "../tickets/create-ticket";
import { getRequestDetail, listRequests } from "./read-requests";
import { changeRequest } from "./change-request";

type Db = Parameters<typeof addTicket>[0];
type Member = Parameters<typeof addTicket>[2];

// test_setup は更新権限を持たない。承認範囲や脱退状態ごとにチームを分ける。
async function fixture(db: Db, leader: Member, member: Member, approvalScope: typeof teams.$inferSelect.approvalScope = "leaders", left = false) {
  const teamId = randomUUID();
  const common = { teamId, companyId: leader.companyId };
  await db.insert(teams).values({
    id: teamId, companyId: leader.companyId, name: "申請テスト", creationMode: "approval_required", approvalScope,
  });
  await db.insert(teamMemberships).values([
    { ...common, employeeId: leader.id, role: "leader" },
    { ...common, employeeId: member.id, role: "member", leftAt: left ? new Date() : null },
  ]);
  return teamId;
}

async function pending(teamId: string, employee: Member) {
  const viewer = login(employee);
  const result = await createTicket(viewer, teamId, {
    title: "校正", description: "初稿", dueOn: "2027-01-15", assigneeEmployeeId: null, attachments: [],
  }, { mode: "request", canAssign: false });
  if (!result.ok) throw new Error(result.message);
  return result.ticket.id;
}

function api(teamId: string, ticketId: string) {
  const params = Promise.resolve({ teamId, ticketId });
  function request(body?: unknown, site = "same-origin", cookie = "session") {
    return new NextRequest("http://board/api/teams/" + teamId + "/requests/" + ticketId, {
      method: body instanceof FormData ? "POST" : body === undefined ? "GET" : "PATCH",
      headers: { Cookie: "task_board_employee_session=" + cookie, "sec-fetch-site": site },
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  }
  return {
    list: () => list(request(), { params }),
    get: () => GET(request(), { params }),
    patch: (body: unknown, site?: string, cookie?: string) => PATCH(request(body, site, cookie), { params }),
    submit: (form: FormData) => POST(request(form), { params }),
    file: (attachmentId: string) => download(request(), { params: Promise.resolve({ teamId, ticketId, attachmentId }) }),
  };
}

function revision(version: string, title = "再校正") {
  const form = new FormData();
  for (const [key, value] of Object.entries({ version, title, description: "修正済み", dueDate: "" })) form.set(key, value);
  return form;
}

dbTest("本人と承認者が同じ申請を確認し、差し戻し・再提出を経て担当者付きで承認する", async ({ setupDb, board, folder }) => {
  expect(folder).toBeTruthy();
  const { employeeA: leader, employeeB: member } = board;
  const teamId = await fixture(setupDb, leader, member);
  const id = await pending(teamId, member);
  const call = api(teamId, id);
  const mine = readRequests(await (await call.list()).json());
  expect(mine).toMatchObject({ canReview: false, requests: [{ id, mine: true, status: "pending" }] });
  const reviewer = login(leader);
  const initial = readRequestDetail(await (await call.get()).json(), id);
  expect(initial.assigneeOptions).toHaveLength(2);
  expect(await getTicketDetail(reviewer, teamId, id)).toBeNull();
  expect((await call.patch({ action: "reject", version: initial.version, reason: "不可" })).status).toBe(403);
  const returned = await call.patch({ action: "return", version: initial.version, reason: "  根拠が必要  " });
  expect(returned.status).toBe(200);
  const author = login(member);
  const detail = readRequestDetail(await (await call.get()).json(), id);
  expect(detail.events.at(-1)).toMatchObject({ eventType: "returned", reason: "根拠が必要" });
  const form = revision(detail.version);
  form.append("attachments", new File(["根拠"], "資料.txt"));
  const resubmitted = await call.submit(form);
  expect(resubmitted.status).toBe(200);
  const latest = readRequestDetail(await resubmitted.json(), id);
  expect(latest).toMatchObject({ status: "pending", title: "再校正", ticketNo: initial.ticketNo, dueDate: null });
  expect(latest.events.at(-1)).toMatchObject({
    eventType: "resubmitted", before: { title: "校正", description: "初稿", dueDate: "2027-01-15" },
    after: { title: "再校正", description: "修正済み", dueDate: null },
  });
  expect((await call.submit(form)).status).toBe(409);
  login(leader);
  const approve = { action: "approve", version: initial.version, assigneeEmployeeId: member.id };
  expect((await call.patch(approve)).status).toBe(409);
  expect((await call.patch({ ...approve, version: latest.version, assigneeEmployeeId: randomUUID() })).status).toBe(400);
  const result = await call.patch({ ...approve, version: latest.version });
  expect(result.status).toBe(200);
  expect(readRequestDetail(await result.json(), id).events.map(e => e.eventType)).toEqual([
    "requested", "returned", "resubmitted", "approved",
  ]);
  expect(await listTicketsForBoard(author, teamId)).toMatchObject([{ id, workStatus: "todo", assigneeEmployeeId: member.id }]);
  const published = await getTicketDetail(author, teamId, id);
  expect(published?.events).toMatchObject([{ eventType: "approved", actorName: leader.fullName }]);
  expect(JSON.stringify(published)).not.toContain("根拠が必要");
  const expected = { title: latest.title, description: latest.description, dueDate: latest.dueDate };
  expect(await editTicket(reviewer, teamId, id, { expected, changes: { ...expected, title: "公開後のタイトル" } })).toBe("saved");
  expect((await getRequestDetail(author, teamId, id))?.title).toBe("再校正");
  expect((await listRequests(author, teamId))?.requests[0].title).toBe("再校正");
});

dbTest("承認範囲3種と個別権限の変更を履歴にも適用し、承認だけでは担当者を指定できない", async ({ setupDb, board, folder }) => {
  expect(folder).toBeTruthy();
  const { employeeA, employeeB } = board;
  const teamId = await fixture(setupDb, employeeA, employeeB, "selected_members");
  const id = await addTicket(setupDb, teamId, employeeA, { approvalStatus: "pending", workStatus: null });
  await addTicket(setupDb, teamId, employeeB, { ticketNo: 2 });
  const call = api(teamId, id);
  const viewer = login(employeeB, true);
  expect(readRequests(await (await call.list()).json()).requests).toEqual([]);
  expect((await call.get()).status).toBe(404);
  await setupDb.insert(teamMemberPermissions).values({ teamId, employeeId: employeeB.id, permissionCode: "approve" });
  const leadersOnly = await fixture(setupDb, employeeA, employeeB);
  await setupDb.insert(teamMemberPermissions).values({ teamId: leadersOnly, employeeId: employeeB.id, permissionCode: "approve" });
  expect((await listRequests(viewer, leadersOnly))?.canReview).toBe(false);
  const item = readRequestDetail(await (await call.get()).json(), id);
  expect(item.assigneeOptions).toEqual([]);
  expect((await call.patch({ version: item.version, action: "approve", assigneeEmployeeId: employeeB.id })).status).toBe(403);
  await setupDb.delete(teamMemberPermissions).where(eq(teamMemberPermissions.teamId, teamId));
  expect((await call.get()).status).toBe(404);
  await setupDb.insert(teamMemberPermissions).values({ teamId, employeeId: employeeB.id, permissionCode: "approve" });
  expect((await call.patch({ version: item.version, action: "approve", assigneeEmployeeId: null })).status).toBe(200);
  expect((await getTicketDetail(viewer, teamId, id))?.assigneeEmployeeId).toBeNull();
  await setupDb.delete(teamMemberPermissions).where(eq(teamMemberPermissions.teamId, teamId));
  expect((await call.get()).status).toBe(404);
  expect(await getRequestDetail(login(employeeA), teamId, id)).not.toBeNull();
});

dbTest("自己承認・自己差し戻しを拒否。取り下げ後は履歴だけを残す", async ({ setupDb, board, folder }) => {
  expect(folder).toBeTruthy();
  const { employeeA, employeeB } = board;
  const teamId = await fixture(setupDb, employeeA, employeeB, "all_members");
  const id = await pending(teamId, employeeB);
  expect((await listRequests(login(employeeB), teamId))?.canReview).toBe(true);
  const call = api(teamId, id);
  const { version } = readRequestDetail(await (await call.get()).json(), id);
  expect((await call.patch({ action: "approve", assigneeEmployeeId: null, version })).status).toBe(403);
  expect((await call.patch({ action: "return", reason: "不可", version })).status).toBe(403);
  const withdrawn = await call.patch({ action: "withdraw", version });
  expect(readRequestDetail(await withdrawn.json(), id)).toMatchObject({ status: "withdrawn", title: "校正" });
  expect((await call.patch({ action: "withdraw", version })).status).toBe(409);
  expect(await listTicketsForBoard(login(employeeB), teamId)).toEqual([]);
});

dbTest("脱退者は閲覧できず、承認待ちのまま残る。差し戻しは不可、理由付きの却下は可能", async ({ setupDb, board, folder }) => {
  expect(folder).toBeTruthy();
  const { employeeA, employeeB } = board;
  const teamId = await fixture(setupDb, employeeA, employeeB, "leaders", true);
  const id = await addTicket(setupDb, teamId, employeeB, { approvalStatus: "pending", workStatus: null });
  const call = api(teamId, id);
  login(employeeA);
  const { version } = readRequestDetail(await (await call.get()).json(), id);
  expect(readRequests(await (await call.list()).json()).requests[0].applicantActive).toBe(false);
  expect((await call.patch({ action: "return", reason: "不可", version })).status).toBe(403);
  expect((await call.patch({ action: "reject", reason: "  ", version })).status).toBe(400);
  const result = await call.patch({ action: "reject", reason: "資料不足", version });
  expect(readRequestDetail(await result.json(), id).events.at(-1)).toMatchObject({ eventType: "rejected", reason: "資料不足" });
  login(employeeB);
  expect((await call.get()).status).toBe(404);
  expect((await call.list()).status).toBe(404);
});

dbTest("添付は取得時にも所属と閲覧権限を確認し、再提出で差し替えた旧ファイルを公開しない", async ({ setupDb, board, folder }) => {
  expect(folder).toBeTruthy();
  const { employeeA, employeeB, salesTeam } = board;
  const teamId = await fixture(setupDb, employeeA, employeeB);
  const id = await pending(teamId, employeeB);
  const call = api(teamId, id);
  async function replace(oldId?: string) {
    login(employeeA);
    const { version } = readRequestDetail(await (await call.get()).json(), id);
    const result = await call.patch({ version, action: "return", reason: "添付を確認" });
    const current = readRequestDetail(await result.json(), id);
    login(employeeB);
    const form = revision(current.version);
    if (oldId) form.append("remove", oldId);
    form.append("attachments", new File([oldId ? "new" : "old"], "資料.txt"));
    return readRequestDetail(await (await call.submit(form)).json(), id);
  }
  const original = await replace();
  const originalId = original.attachments[0].id;
  expect((await api(teamId, randomUUID()).file(originalId)).status).toBe(404);
  const author = login(employeeB);
  expect(await (await call.file(originalId)).text()).toBe("old");
  expect(await getTicketAttachment(author, teamId, id, originalId)).toBeNull();
  expect(await getRequestDetail({ ...author, companyId: randomUUID() }, teamId, id)).toBeNull();
  expect(await getRequestDetail(author, salesTeam.id, id)).toBeNull();
  const latest = await replace(originalId);
  expect(latest.attachments).toHaveLength(1);
  expect((await call.file(originalId)).status).toBe(404);
  const reviewer = login(employeeA);
  const newId = latest.attachments[0].id;
  expect(await (await call.file(newId)).text()).toBe("new");
  expect((await call.patch({ action: "approve", version: latest.version, assigneeEmployeeId: null })).status).toBe(200);
  expect(await getTicketAttachment(reviewer, teamId, id, originalId)).toBeNull();
  expect((await getTicketAttachment(reviewer, teamId, id, newId))?.bytes.toString()).toBe("new");
  login({ id: randomUUID(), companyId: employeeA.companyId });
  expect((await call.file(newId)).status).toBe(404);
});

dbTest("同時に承認と取り下げを送っても確定するのは1件だけ", async ({ setupDb, board, folder }) => {
  expect(folder).toBeTruthy();
  const { employeeA, employeeB } = board;
  const teamId = await fixture(setupDb, employeeA, employeeB);
  const id = await pending(teamId, employeeB);
  const reviewer = login(employeeA);
  const { version } = (await getRequestDetail(reviewer, teamId, id))!;
  const results = await Promise.all([
    changeRequest(reviewer, teamId, id, { action: "approve", assigneeEmployeeId: null, version }),
    changeRequest(login(employeeB), teamId, id, { action: "withdraw", version }),
  ]);
  expect(results.sort()).toEqual(["conflict", "saved"]);
  expect(await setupDb.select().from(ticketEvents).where(eq(ticketEvents.ticketId, id))).toHaveLength(2);
});

dbTest("未認証・別サイト・不正な本文・再提出の不備を拒否する", async ({ setupDb, board, folder }) => {
  expect(folder).toBeTruthy();
  const { employeeA, employeeB } = board;
  const teamId = await fixture(setupDb, employeeA, employeeB);
  const id = await pending(teamId, employeeB);
  const call = api(teamId, id);
  expect((await call.patch({}, "same-origin", "")).status).toBe(401);
  expect((await call.patch({}, "cross-site")).status).toBe(403);
  expect((await call.patch({ action: "return", reason: " " })).status).toBe(400);
  login(employeeA);
  const { version } = readRequestDetail(await (await call.get()).json(), id);
  expect((await call.patch({ version, action: "return", reason: "要修正" })).status).toBe(200);
  login(employeeB);
  expect((await call.submit(revision("1", "  "))).status).toBe(400);
  const form = revision("1");
  form.append("attachments", new File(["invalid"], "invalid.png"));
  expect((await call.submit(form)).status).toBe(400);
  expect((await call.get()).headers.get("cache-control")).toBe("no-store");
});

test("送信内容と応答を検証し、別の申請や不正な状態を受け取らない", () => {
  expect(isDecision({ action: "withdraw", version: "1", reason: "不可" })).toBe(false);
  expect(isDecision({ action: "approve", version: "1", assigneeEmployeeId: "bad" })).toBe(false);
  expect(() => readRequestDetail({ request: { id: randomUUID() } }, randomUUID())).toThrow();
  expect(() => readRequests({ team: { teamId: randomUUID(), role: "member", name: "テスト", viewerEmployeeId: randomUUID() },
    canReview: false, requests: [{ status: "not_required" }] })).toThrow();
});

dbTest("再提出は本人だけ。無関係な添付IDや上限超過では申請と履歴を変更しない", async ({ setupDb, board, folder }) => {
  expect(folder).toBeTruthy();
  const { employeeA, employeeB } = board;
  const teamId = await fixture(setupDb, employeeA, employeeB);
  const id = await pending(teamId, employeeB);
  const call = api(teamId, id);
  login(employeeA);
  async function sendBack(version: string) {
    const result = await call.patch({ version, action: "return", reason: "ファイルを追加してください" });
    return readRequestDetail(await result.json(), id);
  }
  const first = await sendBack(readRequestDetail(await (await call.get()).json(), id).version);
  expect((await call.submit(revision(first.version))).status).toBe(403);
  login(employeeB);
  const form = revision(first.version);
  form.append("attachments", new File(["original"], "原本.txt"));
  const resubmitted = readRequestDetail(await (await call.submit(form)).json(), id);
  login(employeeA);
  const second = await sendBack(resubmitted.version);
  login(employeeB);
  const invalid = revision(second.version, "反映しない");
  invalid.append("remove", randomUUID());
  expect((await call.submit(invalid)).status).toBe(409);
  invalid.delete("remove");
  for (let i = 0; i < 5; i++) invalid.append("attachments", new File(["text"], i + ".txt"));
  expect((await call.submit(invalid)).status).toBe(400);
  const result = readRequestDetail(await (await call.get()).json(), id);
  expect(result.title).toBe(second.title);
  expect(result.events).toEqual(second.events);
  expect(result.attachments).toEqual(second.attachments);
  expect(result.version).toBe(second.version);
});

dbTest("脱退済みの申請者の申請も承認でき、担当候補には現役だけが並ぶ", async ({ setupDb, board }) => {
  const { employeeA, employeeB } = board;
  const teamId = await fixture(setupDb, employeeA, employeeB, "leaders", true);
  const id = await addTicket(setupDb, teamId, employeeB, { approvalStatus: "pending", workStatus: null });
  const call = api(teamId, id);
  login(employeeA);
  const item = readRequestDetail(await (await call.get()).json(), id);
  expect(item.assigneeOptions.map(option => option.employeeId)).toEqual([employeeA.id]);
  expect((await call.patch({ version: item.version, action: "approve", assigneeEmployeeId: employeeB.id })).status).toBe(400);
  expect((await call.patch({ version: item.version, action: "approve", assigneeEmployeeId: null })).status).toBe(200);
});

dbTest("申請者以外や承認待ちの再提出では添付を読み込まない", async ({ setupDb, board }) => {
  const { employeeA, employeeB } = board;
  const teamId = await fixture(setupDb, employeeA, employeeB);
  const ticketId = await pending(teamId, employeeB);
  const params = Promise.resolve({ teamId, ticketId });
  for (const [member, status] of [[employeeA, 403], [employeeB, 409]] as const) {
    login(member);
    const request = new NextRequest("http://board/api/teams/" + teamId + "/requests/" + ticketId + "/resubmit", {
      method: "POST", headers: { Cookie: "task_board_employee_session=session" }, body: revision("1"),
    });
    const read = vi.spyOn(request, "formData");
    expect((await POST(request, { params })).status).toBe(status);
    expect(read).not.toHaveBeenCalled();
  }
});

dbTest("差し戻し後に申請者が脱退したときだけ承認者が理由付きで終了できる", async ({ board, setupDb }) => {
  const { employeeA, employeeB } = board;
  login(employeeA);
  for (const left of [false, true]) {
    const teamId = await fixture(setupDb, employeeA, employeeB, "leaders", left);
    const id = await addTicket(setupDb, teamId, employeeB, { approvalStatus: "returned", workStatus: null });
    const call = api(teamId, id);
    const { version } = readRequestDetail(await (await call.get()).json(), id);
    expect((await call.patch({ action: "approve", assigneeEmployeeId: null, version })).status).toBe(403);
    expect((await call.patch({ action: "reject", reason: " ", version })).status).toBe(400);
    const reject = () => call.patch({ action: "reject", reason: "担当業務終了", version });
    const result = await reject();
    expect(result.status).toBe(left ? 200 : 403);
    if (left) {
      expect(readRequestDetail(await result.json(), id)).toMatchObject({
        status: "rejected", events: [{ eventType: "rejected", reason: "担当業務終了" }],
      });
      expect((await reject()).status).toBe(409);
    }
  }
});
