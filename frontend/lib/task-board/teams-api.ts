import "server-only";
import { notFound } from "next/navigation";
import { readTeams, type TeamListResponse } from "@team-task-board/board-contracts/teams";
import { readBoard, type BoardResponse } from "@team-task-board/board-contracts/tickets";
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

// チーム名・役割と列ごとのチケットを1回で取得する。チーム詳細は別に呼ばない。
export async function getBoard(teamId: string): Promise<BoardResponse | null> {
  const response = await fetchBoardWithSession(
    `${TEAMS_PATH}/${encodeURIComponent(teamId)}/board`,
  );
  // 他社・未所属・存在しないチームは、同じ「見つかりません」画面を表示する。
  if (response?.status === 404) notFound();
  return readResponse(response, readBoard);
}
