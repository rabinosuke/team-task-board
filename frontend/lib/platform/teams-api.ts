import "server-only";
import { readTeam, readTeams, type TeamSummary } from "@team-task-board/contracts/teams";
import { fetchPlatformWithSession } from "./fetch-with-session";

const TEAMS_PATH = "/api/teams";

// ログイン中の社員が所属するチームの一覧を取得する。
export async function getTeams(): Promise<TeamSummary[]> {
  const response = await fetchPlatformWithSession(TEAMS_PATH);
  if (response.status !== 200) {
    throw new Error("チーム一覧の取得に失敗しました");
  }

  return readTeams(await response.json());
}

// 指定されたチームを1件取得する。APIが404を返したら null を返す。
export async function getTeam(teamId: string): Promise<TeamSummary | null> {
  const response = await fetchPlatformWithSession(
    `${TEAMS_PATH}/${encodeURIComponent(teamId)}`,
  );

  if (response.status === 404) {
    return null;
  }
  if (response.status !== 200) {
    throw new Error("チームの取得に失敗しました");
  }

  return readTeam(await response.json());
}
