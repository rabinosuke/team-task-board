import type { TicketDetailResponse } from "@team-task-board/board-contracts/tickets";
import type { NextRequest } from "next/server";
import { withTeamAccess } from "../../../../../../teams/with-team-access";
import { getTicketDetail } from "../../../../../../tickets/get-ticket-detail";

// URLの [teamId] と [ticketId] に対応する型。
type TicketDetailParams = {
  teamId: string;
  ticketId: string;
};

// GET /api/teams/{teamId}/tickets/{ticketId}
// チケット詳細を1件取得する。
export function GET(
  request: NextRequest,
  { params }: { params: Promise<TicketDetailParams> },
) {
  // 1. 本人確認・チームIDの形式確認・所属確認を行う。
  return withTeamAccess<TicketDetailResponse>(
    request,
    params,
    "チケット詳細",

    // 所属確認に成功した場合だけ実行する。
    async (employee, team) => {

      // 2. URLからチケットIDを取り出す。
      const { ticketId } = await params;

      // 3. 所属確認済みのチームから、
      // ログイン中の社員が閲覧できるチケットを1件取得する。
      const ticket = await getTicketDetail(
        employee,
        team.teamId,
        ticketId,
      );

      // 4. ID不正・対象なし・閲覧対象外の場合。
      // nullを返すことで共通処理が404を返す。
      if (ticket === null) {
        return null;
      }

      // 5. 添付一覧と公開できる変更履歴を含むチケット詳細を返す。
      // 共通処理がJSON形式に変換して200を返す。
      return {
        ticket,
      };
    },

    // 404の場合に返すメッセージ。
    "チケットが見つかりません。",
  );
}