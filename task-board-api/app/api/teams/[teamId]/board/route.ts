import type { BoardResponse } from "@team-task-board/board-contracts/tickets";
import type { NextRequest } from "next/server";
import { getTicketPermissions } from "../../../../../teams/get-ticket-permissions";

// ① 担当者候補を取得する関数を読み込む。
import { listAssigneeOptions } from "../../../../../teams/list-assignee-options";

import { withTeamSnapshot } from "../../../../../teams/with-team-access";
import { buildBoardColumns } from "../../../../../tickets/build-board-columns";
import { listTicketsForBoard } from "../../../../../tickets/list-tickets-for-board";

// ボード画面の表示に必要な情報を取得する。
export function GET(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string }> },
) {
  // ログイン確認・チーム所属確認を実行する。
  return withTeamSnapshot<BoardResponse>(
    request,
    params,
    "ボード",
    async (employee, team, db) => {

      // ログイン中の社員の起票権限を取得する。
      const ticketPermissions = await getTicketPermissions(
        employee,
        team.teamId,
        db,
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
        db,
      );

      // ボードに表示するチケット一覧を取得する。
      const tickets = await listTicketsForBoard(
        employee,
        team.teamId,
        db,
      );

      // チーム情報とボードの表示に必要な情報を返す。
      return {
        team: {
          // チームID・チーム名・役割を展開する。
          ...team,

          // ログイン中の社員の内部ID。
          // フロントで自分の担当チケットを判定するために使用する。
          viewerEmployeeId: employee.employeeId,

          // ログイン中の社員の起票権限。
          ticketPermissions,

          // 新規起票で選択できる担当者候補。
          assigneeOptions,
        },

        // チケットを未着手・作業中・完了に振り分ける。
        columns: buildBoardColumns(tickets),
      };
    },
  );
}