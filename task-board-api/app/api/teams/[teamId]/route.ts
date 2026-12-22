import type { TeamResponse } from "@team-task-board/board-contracts/teams";
import type { NextRequest } from "next/server";
import { withTeamAccess } from "../../../../teams/with-team-access";

export function GET(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string }> },
) {
  // 所属確認で取得したチームをそのまま返し、同じチームを再検索しない。
  return withTeamAccess<TeamResponse>(request, params, "チーム情報", (_employee, team) => ({ team }));
}
