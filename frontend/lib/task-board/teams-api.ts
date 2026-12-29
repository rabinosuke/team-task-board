import "server-only";
import { readMembers } from "@team-task-board/board-contracts/members";
import { readSettings } from "@team-task-board/board-contracts/settings";
import { readRequests, type RequestsResponse } from "@team-task-board/board-contracts/requests";
import { readTeams, type TeamListResponse } from "@team-task-board/board-contracts/teams";
import {
  readArchivedTickets, readBoard, readCompletedTickets,
  type ArchivedTicketsResponse, type BoardResponse, type CompletedTicketsResponse,
} from "@team-task-board/board-contracts/tickets";
import { fetchBoardWithSession } from "./fetch-with-session";

const TEAMS_PATH = "/api/teams";

// 取得失敗はnullで伝える。所属やカードが0件なら、配列を含む正常な応答を返す。
async function readResponse<T>(response: Response | null, parse: (body: unknown) => T) {
  if (response?.status !== 200) return null;
  try {
    return parse(await response.json());
  } catch (error) {
    console.error("ボードAPIの応答を読み取れませんでした。", error);
    return null;
  }
}

// 所属が0件でも、社員管理やチーム作成の権限を画面へ渡す。
export async function getTeams(): Promise<TeamListResponse | null> {
  const response = await fetchBoardWithSession(TEAMS_PATH);
  return readResponse(response, readTeams);
}

// 同じチームの画面では、未所属などの404と一時的な取得失敗を区別する。
async function getTeamView<T extends BoardResponse | CompletedTicketsResponse | ArchivedTicketsResponse | RequestsResponse>(
  teamId: string,
  path: "board" | "requests" | "tickets/completed" | "tickets/archived",
  parse: (body: unknown) => T,
): Promise<T | "not-found" | null> {
  const response = await fetchBoardWithSession(
    `${TEAMS_PATH}/${encodeURIComponent(teamId)}/${path}`,
  );
  if (response?.status === 404) return "not-found";
  const result = await readResponse(response, parse);
  return result?.team.teamId === teamId.toLowerCase() ? result : null;
}

// チーム名・役割と列ごとのチケットを1回で取得する。チーム詳細は別に呼ばない。
export function getBoard(teamId: string) {
  return getTeamView(teamId, "board", readBoard);
}

// 期間制限のない完了一覧は、開いたときだけ取得する。
export function getCompletedTickets(teamId: string) {
  return getTeamView(teamId, "tickets/completed", readCompletedTickets);
}

export function getRequests(teamId: string) {
  return getTeamView(teamId, "requests", readRequests);
}

export function getArchivedTickets(teamId: string) {
  return getTeamView(teamId, "tickets/archived", readArchivedTickets);
}

async function getAdminPage<T>(teamId: string, page: "settings" | "members", parse: (body: unknown, id: string) => T) {
  const response = await fetchBoardWithSession(`${TEAMS_PATH}/${encodeURIComponent(teamId)}/${page}`);
  if (response?.status === 403) return "forbidden" as const;
  if (response?.status === 404) return "not-found" as const;
  return readResponse(response, body => parse(body, teamId));
}

export function getTeamSettings(teamId: string) {
  return getAdminPage(teamId, "settings", readSettings);
}

export function getTeamMembers(teamId: string) {
  return getAdminPage(teamId, "members", readMembers);
}
