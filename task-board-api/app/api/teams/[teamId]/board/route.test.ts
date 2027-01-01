import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getTicketPermissions } from "../../../../../teams/get-ticket-permissions";
import { findTeamForEmployee } from "../../../../../teams/list-teams-for-employee";
import { listTicketsForBoard } from "../../../../../tickets/list-tickets-for-board";
import { getBoardSortOrder, saveBoardSortOrder } from "../../../../../teams/board-preferences";
import { GET, PATCH } from "./route";

vi.mock("../../../../../teams/board-preferences", () => ({
  getBoardSortOrder: vi.fn(),
  saveBoardSortOrder: vi.fn(),
}));

// 同じ読み取り接続を所属・権限・チケットに渡すことを検査する。
const snapshot = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock("@team-task-board/db-client", () => ({
  getDb: () => ({ transaction: (read: (db: typeof snapshot) => unknown) => read(snapshot) }),
}));

// 起票権限を取得する関数をテスト用に置き換える。
vi.mock("../../../../../teams/get-ticket-permissions", () => ({
  getTicketPermissions: vi.fn(),
}));

// チーム所属を確認する関数をテスト用に置き換える。
vi.mock("../../../../../teams/list-teams-for-employee", () => ({
  findTeamForEmployee: vi.fn(),
}));

// チケット一覧を取得する関数をテスト用に置き換える。
vi.mock("../../../../../tickets/list-tickets-for-board", () => ({
  listTicketsForBoard: vi.fn(),
}));

// テスト用のログイン社員。
const viewer = {
  companyId: "f710ebdd-b20f-49df-a319-2740d682584d",
  employeeId: "73222091-d3a8-44b0-8eb8-81891111e90a",
  isCompanyAdmin: false,
};

// テスト用のチーム。
const team = {
  teamId: "047b09c4-7d97-43e0-80b9-7ca2217eb08a",
  name: "開発",
  role: "member",
} as const;

// テスト用の起票権限。
// 直接起票可能・担当者の割り振り不可。
const ticketPermissions = {
  mode: "direct",
  canAssign: false,
} as const;

// 認証APIをテスト用に置き換える。
const sessionApi = vi.fn();

// 各テストの実行前に初期状態を準備する。
beforeEach(() => {
  vi.stubEnv("PLATFORM_API_ORIGIN", "http://platform-api:3000");
  vi.stubGlobal("fetch", sessionApi);

  // ログイン済みの社員を返す。
  sessionApi.mockResolvedValue(Response.json({ viewer }));

  // 所属しているチームを返す。
  vi.mocked(findTeamForEmployee).mockResolvedValue(team);

  // 起票権限を返す。
  vi.mocked(getTicketPermissions).mockResolvedValue(ticketPermissions);

  vi.mocked(getBoardSortOrder).mockResolvedValue("newest_first");
  // チケットは初期状態で0件。
  vi.mocked(listTicketsForBoard).mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function openBoard(teamId: string = team.teamId, cookie = "task_board_employee_session=sample") {
  const request = new NextRequest(`http://board/api/teams/${teamId}/board`, {
    headers: { Cookie: cookie },
  });
  const response = await GET(request, { params: Promise.resolve({ teamId }) });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response;
}

test("初回の空のボードでも適用した並び順を返す", async () => {
  const response = await openBoard();
  expect((await response.json()).sortOrder).toBe("newest_first");
});

test("CookieなしならチームIDの形式より先に401を返す", async () => {
  const response = await openBoard("invalid", "other=abc");
  expect(response.status).toBe(401);
  expect(sessionApi).not.toHaveBeenCalled();
  expect(findTeamForEmployee).not.toHaveBeenCalled();
  expect(getTicketPermissions).not.toHaveBeenCalled();
  expect(listTicketsForBoard).not.toHaveBeenCalled();
});

test("期限切れでもチーム検索をせず401を返す", async () => {
  sessionApi.mockResolvedValue(new Response(null, { status: 401 }));
  expect((await openBoard("invalid")).status).toBe(401);
  expect(findTeamForEmployee).not.toHaveBeenCalled();
  expect(getTicketPermissions).not.toHaveBeenCalled();
  expect(listTicketsForBoard).not.toHaveBeenCalled();
});

test("ログイン後にチームIDの形式が不正ならDBを検索せず404を返す", async () => {
  expect((await openBoard("invalid")).status).toBe(404);
  expect(findTeamForEmployee).not.toHaveBeenCalled();
  expect(getTicketPermissions).not.toHaveBeenCalled();
  expect(listTicketsForBoard).not.toHaveBeenCalled();
});

test("所属を確認できない場合はチケットを取得せず404を返す", async () => {
  vi.mocked(findTeamForEmployee).mockResolvedValue(null);
  expect((await openBoard()).status).toBe(404);
  expect(getTicketPermissions).not.toHaveBeenCalled();
  expect(listTicketsForBoard).not.toHaveBeenCalled();
});

test("社員用Cookieだけを転送し、所属確認済みのチームとカードを一緒に返す", async () => {
  const ticket = {
    id: "80eea050-793d-4d31-a367-5ff0769b9667",
    title: "画面を確認する",
    workStatus: "in_progress",
    assigneeEmployeeId: viewer.employeeId,
    assigneeName: "テスト担当者",
    dueDate: null,
    canChangeStatus: true,
    hasAttachments: false,
  } as const;
  vi.mocked(listTicketsForBoard).mockResolvedValue([ticket]);

  const response = await openBoard(team.teamId, "other=abc; task_board_employee_session=sample");
  // 担当者名は検索結果に含まれる。基盤APIとの通信はセッション照合の1回だけ。
  expect(sessionApi).toHaveBeenCalledTimes(1);
  expect(sessionApi).toHaveBeenCalledWith(
    new URL("http://platform-api:3000/internal/employee-session"),
    expect.objectContaining({ headers: { Cookie: "task_board_employee_session=sample" } }),
  );
  expect(findTeamForEmployee).toHaveBeenCalledWith(viewer, team.teamId, snapshot);
  expect(getTicketPermissions).toHaveBeenCalledWith(viewer, team.teamId, snapshot);
  expect(getBoardSortOrder).toHaveBeenCalledWith(snapshot, team.teamId, viewer.employeeId);
  expect(listTicketsForBoard).toHaveBeenCalledWith(viewer, team.teamId, snapshot, "newest_first");
  expect(response.status).toBe(200);
  expect(listTicketsForBoard).toHaveBeenCalledTimes(1);
  expect(await response.json()).toEqual({
    team: { ...team, viewerEmployeeId: viewer.employeeId, ticketPermissions, assigneeOptions: [] },
    sortOrder: "newest_first",
    columns: [
      { workStatus: "todo", label: "未着手", tickets: [] },
      { workStatus: "in_progress", label: "作業中", tickets: [ticket] },
      { workStatus: "done", label: "完了", tickets: [] },
    ],
  });
});

test("カードも担当者候補も0件でも、本人の社員IDと空の3列を返す", async () => {
  const response = await openBoard();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    team: { ...team, viewerEmployeeId: viewer.employeeId, ticketPermissions, assigneeOptions: [] },
    sortOrder: "newest_first",
    columns: [
      { workStatus: "todo", label: "未着手", tickets: [] },
      { workStatus: "in_progress", label: "作業中", tickets: [] },
      { workStatus: "done", label: "完了", tickets: [] },
    ],
  });
});

test("基盤APIの応答形式が不正なら503。DBには問い合わせない", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  sessionApi.mockResolvedValue(Response.json({ viewer: {} }));
  expect((await openBoard()).status).toBe(503);
  expect(findTeamForEmployee).not.toHaveBeenCalled();
  expect(getTicketPermissions).not.toHaveBeenCalled();
});

test("基盤APIが応答しない場合は503を返す", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  sessionApi.mockRejectedValue(new Error("timeout"));
  expect((await openBoard()).status).toBe(503);
  expect(findTeamForEmployee).not.toHaveBeenCalled();
  expect(getTicketPermissions).not.toHaveBeenCalled();
});

test("チケット検索中のDB障害では503を返す", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(listTicketsForBoard).mockRejectedValue(new Error("DB unavailable"));
  expect((await openBoard()).status).toBe(503);
});

test("所属確認でDB障害が発生した場合は503を返し、チケットは検索しない", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(findTeamForEmployee).mockRejectedValue(new Error("DB unavailable"));

  const response = await openBoard();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    message: "現在ボードを取得できません。時間をおいて再度お試しください。",
  });
  expect(listTicketsForBoard).not.toHaveBeenCalled();
});

test("URLの大文字UUIDは所属確認で取得したチームのIDに揃えて検索する", async () => {
  const response = await openBoard(team.teamId.toUpperCase());
  expect(response.status).toBe(200);
  expect(findTeamForEmployee).toHaveBeenCalledWith(viewer, team.teamId.toUpperCase(), snapshot);
  expect(getTicketPermissions).toHaveBeenCalledWith(viewer, team.teamId, snapshot);
  expect(getBoardSortOrder).toHaveBeenCalledWith(snapshot, team.teamId, viewer.employeeId);
  expect(listTicketsForBoard).toHaveBeenCalledWith(viewer, team.teamId, snapshot, "newest_first");
});

// 最初の所属確認の後、権限を調べる時点でチームを外れていた場合。
test("権限取得時に所属を確認できなければ404を返し、チケットを検索しない", async () => {
  vi.mocked(getTicketPermissions).mockResolvedValue(null);

  const response = await openBoard();

  expect(response.status).toBe(404);
  expect(listTicketsForBoard).not.toHaveBeenCalled();
});

// 所属中の社員は、直接起票できない場合もボードを閲覧できる。
test.each(["request", "forbidden"] as const)(
  "起票区分が%sでもボードを取得でき、本人の起票権限が返る",
  async (mode) => {
    const permissions = { mode, canAssign: false };
    vi.mocked(getTicketPermissions).mockResolvedValue(permissions);

    const response = await openBoard();

    expect(response.status).toBe(200);
    expect((await response.json()).team).toEqual({
      ...team,
      viewerEmployeeId: viewer.employeeId,
      ticketPermissions: permissions,
      assigneeOptions: [],
    });
  },
);

test("設定と同じ順でチケットを読み、空のボードにも設定を返す", async () => {
  vi.mocked(getBoardSortOrder).mockResolvedValue("due_soonest");
  expect((await (await openBoard()).json()).sortOrder).toBe("due_soonest");
  expect(listTicketsForBoard).toHaveBeenCalledWith(viewer, team.teamId, snapshot, "due_soonest");
});

const input = {
  expectedViewerEmployeeId: viewer.employeeId, expectedSortOrder: "newest_first", sortOrder: "oldest_first",
};

async function update(body: unknown, site = "same-origin", cookie = "task_board_employee_session=test",
  contentType = "application/json; charset=utf-8") {
  const request = new NextRequest("http://board/api/teams/" + team.teamId + "/board", {
    method: "PATCH", headers: { Cookie: cookie, "Sec-Fetch-Site": site, "Content-Type": contentType },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const response = await PATCH(request, { params: Promise.resolve({ teamId: team.teamId }) });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response;
}

test.each([["saved", 204], ["missing", 404], ["conflict", 409], ["viewer-changed", 403]] as const)(
  "一般メンバーの並び順変更 %s は %i を返す", async (result, status) => {
    vi.mocked(saveBoardSortOrder).mockResolvedValue(result);
    expect((await update(input)).status).toBe(status);
    expect(saveBoardSortOrder).toHaveBeenCalledWith(viewer, team.teamId, input);
  },
);

test("並び順の保存前に本人・所属と送信元を確認する", async () => {
  expect((await update(input, "same-origin", "")).status).toBe(401);
  expect((await update(input, "cross-site")).status).toBe(403);
  sessionApi.mockResolvedValue(Response.json({ viewer }));
  vi.mocked(findTeamForEmployee).mockResolvedValue(null);
  expect((await update(input)).status).toBe(404);
  expect(saveBoardSortOrder).not.toHaveBeenCalled();
});

test("不正な区分、比較元の欠落、余分な項目、壊れたJSONは保存しない", async () => {
  for (const body of [null, "{", {}, { ...input, sortOrder: "manual" }, { ...input, sortOrder: null },
    { ...input, expectedSortOrder: undefined }, { ...input, expectedSortOrder: "old" },
    { ...input, expectedViewerEmployeeId: "abc" }, { ...input, employeeId: viewer.employeeId }]) {
    sessionApi.mockResolvedValue(Response.json({ viewer }));
    expect((await update(body)).status).toBe(400);
  }
  sessionApi.mockResolvedValue(Response.json({ viewer }));
  expect((await update(input, "same-origin", "task_board_employee_session=test", "text/plain")).status).toBe(400);
  expect(saveBoardSortOrder).not.toHaveBeenCalled();
});

test("並び順の保存中にDB障害が起きたら503を返す", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(saveBoardSortOrder).mockRejectedValue(new Error("DB unavailable"));
  expect((await update(input)).status).toBe(503);
});
