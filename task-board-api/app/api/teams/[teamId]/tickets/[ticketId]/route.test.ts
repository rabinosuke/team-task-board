import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readTicketDetail, type TicketDetail } from "@team-task-board/board-contracts/tickets";
import { getDb } from "@team-task-board/db-client";
import { findTeamForEmployee } from "../../../../../../teams/list-teams-for-employee";
import { getTicketDetail } from "../../../../../../tickets/get-ticket-detail";
import { GET } from "./route";

// ========================================
// テスト用に関数を置き換える
// ========================================

// チームへの所属確認をテスト用に置き換える。
vi.mock("../../../../../../teams/list-teams-for-employee", () => ({
  findTeamForEmployee: vi.fn(),
}));

// 実際のDBに接続しないようにする。
vi.mock("@team-task-board/db-client", () => ({
  getDb: vi.fn(),
}));

// チケット詳細取得関数の呼び出しを記録する。
// 戻り値を指定しない場合は実際の関数を実行する。
vi.mock("../../../../../../tickets/get-ticket-detail", {
  spy: true,
});

// ========================================
// テスト用データ
// ========================================

// ログイン中の社員。
const viewer = {
  companyId: "f710ebdd-b20f-49df-a319-2740d682584d",
  employeeId: "73222091-d3a8-44b0-8eb8-81891111e90a",
  isCompanyAdmin: false,
};

// 所属しているチーム。
const team = {
  teamId: "047b09c4-7d97-43e0-80b9-7ca2217eb08a",
  name: "開発",
  role: "member",
} as const;

// 取得するチケット詳細。
const ticket = {
  id: "80eea050-793d-4d31-a367-5ff0769b9667",
  ticketNo: 12,
  title: "仕様を確認する",
  description: "詳細画面を確認する",
  workStatus: "done",
  assigneeEmployeeId: null,
  assigneeName: null,
  dueDate: null,
  archivedAt: "2026-12-01T00:00:00.000Z",
  attachments: [],
  canChangeStatus: false,
  canEdit: false,
  canArchive: false,
  assignment: { canClaim: false, canAssign: false, canReassign: false, canUnassign: false, options: [] },
  events: [{ eventType: "approved", actorName: "承認担当", occurredAt: "2026-11-01T00:00:00.000Z" }],
} satisfies TicketDetail;

// 共通基盤の認証APIをテスト用に置き換える。
const sessionApi = vi.fn();

// ========================================
// 各テストの事前準備
// ========================================

beforeEach(() => {

  // 共通基盤APIの接続先を設定する。
  vi.stubEnv("PLATFORM_API_ORIGIN", "http://platform-api:3000");

  // fetchをテスト用の関数に置き換える。
  vi.stubGlobal("fetch", sessionApi);

  // ログイン済みの社員を返す。
  sessionApi.mockResolvedValue(Response.json({ viewer }));

  // 所属しているチームを返す。
  vi.mocked(findTeamForEmployee).mockResolvedValue(team);
});

// ========================================
// 各テスト終了後の後片付け
// ========================================

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// ========================================
// 詳細取得APIを実行する共通関数
// ========================================

async function openTicket(
  teamId: string = team.teamId,
  ticketId: string = ticket.id,
  cookie = "task_board_employee_session=sample",
) {

  // ブラウザから送られてくるリクエストを再現する。
  const request = new NextRequest(
    `http://board/api/teams/${teamId}/tickets/${ticketId}`,
    {
      headers: { Cookie: cookie },
    },
  );

  // 実際のroute.tsのGET関数を実行する。
  const response = await GET(request, {
    params: Promise.resolve({
      teamId,
      ticketId,
    }),
  });

  // 成功時もエラー時もキャッシュされないことを確認する。
  expect(response.headers.get("Cache-Control")).toBe("no-store");

  return response;
}

// ========================================
// 404の応答を確認する共通関数
// ========================================

async function expectNotFound(response: Response) {

  // HTTPステータスを確認する。
  expect(response.status).toBe(404);

  // 閲覧できない理由によってメッセージが変わらないことを確認する。
  expect(await response.json()).toEqual({
    message: "チケットが見つかりません。",
  });
}

// ========================================
// ① Cookieなし
// ========================================

test("社員用Cookieがなければ、IDが不正でも401を優先する", async () => {

  const response = await openTicket(
    "invalid",
    "invalid",
    "other=abc",
  );

  expect(response.status).toBe(401);

  // Cookieがないため認証APIにも問い合わせない。
  expect(sessionApi).not.toHaveBeenCalled();

  // チーム・チケットの検索も実行しない。
  expect(findTeamForEmployee).not.toHaveBeenCalled();
  expect(getTicketDetail).not.toHaveBeenCalled();
});

// ========================================
// ② セッション期限切れ
// ========================================

test("セッションが期限切れなら検索せず401を返す", async () => {

  // 認証APIが401を返す状況を再現する。
  sessionApi.mockResolvedValue(
    new Response(null, { status: 401 }),
  );

  expect((await openTicket()).status).toBe(401);

  expect(findTeamForEmployee).not.toHaveBeenCalled();
  expect(getTicketDetail).not.toHaveBeenCalled();
});

// ========================================
// ③ チームID不正
// ========================================

test("チームIDが不正なら所属を検索せず404を返す", async () => {

  await expectNotFound(await openTicket("invalid"));

  expect(findTeamForEmployee).not.toHaveBeenCalled();
  expect(getTicketDetail).not.toHaveBeenCalled();
});

// ========================================
// ④ チーム未所属
// ========================================

test("所属を確認できなければチケットを検索せず404を返す", async () => {

  // チームの所属確認に失敗する状況を再現する。
  vi.mocked(findTeamForEmployee).mockResolvedValue(null);

  await expectNotFound(await openTicket());

  expect(getTicketDetail).not.toHaveBeenCalled();
});

// ========================================
// ⑤ チケットID不正
// ========================================

test("チケットIDが不正なら詳細のDB検索をせず404を返す", async () => {

  await expectNotFound(
    await openTicket(team.teamId, "invalid"),
  );

  // 実際の詳細取得関数が呼ばれることを確認する。
  expect(getTicketDetail).toHaveBeenCalledWith(
    viewer,
    team.teamId,
    "invalid",
  );

  // UUIDチェックで終了するためDBには接続しない。
  expect(getDb).not.toHaveBeenCalled();
});

// ========================================
// ⑥ チケットなし・閲覧対象外
// ========================================

test("対象なし・閲覧対象外で詳細がnullなら404を返す", async () => {

  // 詳細を取得できなかった状況を再現する。
  vi.mocked(getTicketDetail).mockResolvedValueOnce(null);

  await expectNotFound(await openTicket());

  expect(getTicketDetail).toHaveBeenCalledWith(
    viewer,
    team.teamId,
    ticket.id,
  );
});

// ========================================
// ⑦ チケット詳細の取得成功
// ========================================

test("所属確認済みのチームIDで1件取得し、200で詳細を返す", async () => {

  // チケット詳細の取得に成功する状況を再現する。
  vi.mocked(getTicketDetail).mockResolvedValueOnce(ticket);

  // URLのチームIDを大文字にしてAPIを実行する。
  const response = await openTicket(
    team.teamId.toUpperCase(),
  );

  // JSONの応答を取得する。
  const body = await response.json();

  // 正常終了を確認する。
  expect(response.status).toBe(200);

  // チケット検索が1回だけ実行されたことを確認する。
  expect(getTicketDetail).toHaveBeenCalledTimes(1);

  // 所属確認で取得したチームIDを使用していることを確認する。
  expect(getTicketDetail).toHaveBeenCalledWith(
    viewer,
    team.teamId,
    ticket.id,
  );

  // APIが正しいデータを返していることを確認する。
  expect(body).toEqual({ ticket });

  // ④で作成した応答チェックも通ることを確認する。
  expect(readTicketDetail(body)).toEqual(ticket);
});

// ========================================
// ⑧ 認証APIの通信障害
// ========================================

test("認証先の通信障害なら検索せず503を返す", async () => {

  // テスト中のエラーログを非表示にする。
  vi.spyOn(console, "error").mockImplementation(() => {});

  // 認証APIの通信障害を再現する。
  sessionApi.mockRejectedValue(new Error("timeout"));

  expect((await openTicket()).status).toBe(503);

  expect(findTeamForEmployee).not.toHaveBeenCalled();
  expect(getTicketDetail).not.toHaveBeenCalled();
});

// ========================================
// ⑨ 所属確認時のDB障害
// ========================================

test("所属確認でDB障害が発生したら詳細を検索せず503を返す", async () => {

  vi.spyOn(console, "error").mockImplementation(() => {});

  // チーム検索時のDB障害を再現する。
  vi.mocked(findTeamForEmployee).mockRejectedValue(
    new Error("DB error"),
  );

  expect((await openTicket()).status).toBe(503);

  expect(getTicketDetail).not.toHaveBeenCalled();
});

// ========================================
// ⑩ 詳細取得時のDB障害
// ========================================

test("詳細のDB検索に失敗したら503と再試行の案内を返す", async () => {

  vi.spyOn(console, "error").mockImplementation(() => {});

  // チケット詳細取得時のDB障害を再現する。
  vi.mocked(getTicketDetail).mockRejectedValueOnce(
    new Error("DB error"),
  );

  const response = await openTicket();

  expect(response.status).toBe(503);

  // エラーメッセージも確認する。
  expect(await response.json()).toEqual({
    message: "現在チケット詳細を取得できません。時間をおいて再度お試しください。",
  });
});