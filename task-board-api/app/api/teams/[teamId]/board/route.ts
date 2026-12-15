import type { BoardResponse } from "@team-task-board/contracts/tickets";
import type { NextRequest } from "next/server";
import { withTeamAccess } from "../../../../../teams/with-team-access";
import { listTicketsForBoard } from "../../../../../tickets/list-tickets-for-board";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string }> },
) {
  // ログイン・チームIDの形式・所属の確認を通過した社員とチームを受け取る。
  return withTeamAccess<BoardResponse>(request, params, "ボード", async (employee, team) => {
    // DBで確認済みのチームIDを使う。0件なら空配列のままチーム情報と一緒に返す。
    const tickets = await listTicketsForBoard(employee, team.teamId);
    return { team, tickets };
  });
}
