import type { BoardResponse } from "@team-task-board/board-contracts/tickets";
import type { NextRequest } from "next/server";
import { getTicketPermissions } from "../../../../../teams/get-ticket-permissions";

// ① 担当者候補を取得する関数を読み込む。
import { listAssigneeOptions } from "../../../../../teams/list-assignee-options";

import { withTeamAccess } from "../../../../../teams/with-team-access";
import { buildBoardColumns } from "../../../../../tickets/build-board-columns";
import { listTicketsForBoard } from "../../../../../tickets/list-tickets-for-board";

// ボード画面の表示に必要な情報を取得する。
export function GET(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string }> },
) {
  // ログイン確認・チーム所属確認を実行する。
  return withTeamAccess<BoardResponse>(
    request,
    params,
    "ボード",
    async (employee, team) => {

      // ログイン中の社員の起票権限を取得する。
      const ticketPermissions = await getTicketPermissions(
        employee,
        team.teamId,
      );

      // 所属を確認できなくなった場合は404にする。
      if (ticketPermissions === null) {
        return null;
      }

      // ② 新規起票で選べる担当者を取得する。
      // 割り振りができない場合は空の配列が返る。
      const assigneeOptions = await listAssigneeOptions(
        employee,
        team.teamId,
        ticketPermissions,
      );

      // ボードに表示するチケット一覧を取得する。
      const tickets = await listTicketsForBoard(
        employee,
        team.teamId,
      );

      // チーム情報に起票権限と担当者候補を含めて返す。
      return {
        team: {
          ...team,
          ticketPermissions,

          // ③ 担当者候補をフロントに返す。
          assigneeOptions,
        },

        // チケットを未着手・作業中・完了に振り分ける。
        columns: buildBoardColumns(tickets),
      };
    },
  );
}