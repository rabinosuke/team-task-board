import "server-only";
import { readMembers } from "@team-task-board/board-contracts/members";
import { readSettings } from "@team-task-board/board-contracts/settings";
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
