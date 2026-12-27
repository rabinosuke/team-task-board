import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readCompletedTickets } from "@team-task-board/board-contracts/tickets";
import { findTeamForEmployee } from "../../../../../../teams/list-teams-for-employee";
import { listCompletedTickets } from "../../../../../../tickets/list-completed-tickets";
import { GET } from "./route";

vi.mock("../../../../../../teams/list-teams-for-employee", () => ({ findTeamForEmployee: vi.fn() }));
vi.mock("../../../../../../tickets/list-completed-tickets", () => ({ listCompletedTickets: vi.fn() }));

const viewer = { companyId: randomUUID(), employeeId: randomUUID(), isCompanyAdmin: false };
const team = { teamId: randomUUID(), name: "開発", role: "member" } as const;

beforeEach(() => {
  vi.stubEnv("PLATFORM_API_ORIGIN", "http://platform-api:3000");
  vi.stubGlobal("fetch", async () => Response.json({ viewer }));
  vi.mocked(findTeamForEmployee).mockResolvedValue(team);
  vi.mocked(listCompletedTickets).mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function openList(teamId: string = team.teamId, cookie = "task_board_employee_session=sample") {
  const request = new NextRequest(`http://board/api/teams/${teamId}/tickets/completed`, {
    headers: { Cookie: cookie },
  });
  const response = await GET(request, { params: Promise.resolve({ teamId }) });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response;
}

test("未ログインは401、ID不正・未所属は404。チケットは検索しない", async () => {
  expect((await openList("invalid", "")).status).toBe(401);
  expect((await openList("invalid")).status).toBe(404);
  expect(findTeamForEmployee).not.toHaveBeenCalled();
  vi.mocked(findTeamForEmployee).mockResolvedValue(null);
  expect((await openList()).status).toBe(404);
  expect(listCompletedTickets).not.toHaveBeenCalled();
});

test("0件でもチーム・本人のIDと空配列を返す", async () => {
  const response = await openList();
  expect(response.status).toBe(200);
  expect(readCompletedTickets(await response.json())).toEqual({
    team: { ...team, viewerEmployeeId: viewer.employeeId }, tickets: [],
  });
});

test("所属を確認した本人とチームで一覧を取得し、詳細用の情報は要求しない", async () => {
  const tickets = [{
    id: randomUUID(), ticketNo: 8, title: "公開", workStatus: "done" as const,
    assigneeEmployeeId: null, assigneeName: null, dueDate: null,
    completedAt: new Date().toISOString(), archivedAt: null,
  }];
  vi.mocked(listCompletedTickets).mockResolvedValue(tickets);
  const response = await openList();
  expect(findTeamForEmployee).toHaveBeenCalledWith(viewer, team.teamId);
  expect(listCompletedTickets).toHaveBeenCalledWith(viewer, team.teamId);
  expect(response.status).toBe(200);
  expect(readCompletedTickets(await response.json()).tickets).toEqual(tickets);
});

test("DB障害を0件として返さない", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(listCompletedTickets).mockRejectedValue(new Error("DB error"));
  expect((await openList()).status).toBe(503);
});
