import { isBoardSortChange, type BoardResponse } from "@team-task-board/board-contracts/tickets";
import { NextResponse, type NextRequest } from "next/server";
import { getTicketPermissions } from "../../../../../teams/get-ticket-permissions";

// ① 担当者候補を取得する関数を読み込む。
import { listAssigneeOptions } from "../../../../../teams/list-assignee-options";

import { getBoardSortOrder, saveBoardSortOrder } from "../../../../../teams/board-preferences";
import { withTeamAccess, withTeamSnapshot } from "../../../../../teams/with-team-access";
import { buildBoardColumns } from "../../../../../tickets/build-board-columns";
import { listTicketsForBoard } from "../../../../../tickets/list-tickets-for-board";

type Context = { params: Promise<{ teamId: string }> };

// ボード画面の表示に必要な情報を取得する。
export function GET(request: NextRequest, { params }: Context) {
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

      // 適用した設定とカードは同じ時点の値を返す。
      const sortOrder = await getBoardSortOrder(db, team.teamId, employee.employeeId);
      const tickets = await listTicketsForBoard(employee, team.teamId, db, sortOrder);

      // チーム情報とボードの表示に必要な情報を返す。
      return {
        sortOrder,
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

export function PATCH(request: NextRequest, { params }: Context) {
  return withTeamAccess<NextResponse>(request, params, "ボードの並び順", async (employee, team) => {
    const site = request.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin") {
      return NextResponse.json({ message: "送信元を確認できません。" }, { status: 403 });
    }
    const isJson = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
    const input: unknown = isJson && await request.json().catch(() => null);
    if (!isBoardSortChange(input)) {
      return NextResponse.json({ message: "並び順の指定を確認してください。" }, { status: 400 });
    }

    const result = await saveBoardSortOrder(employee, team.teamId, input);
    if (result === "missing") return null;
    if (result === "viewer-changed") {
      return NextResponse.json({ message: "ログイン中の社員が変わりました。" }, { status: 403 });
    }
    if (result === "conflict") {
      return NextResponse.json({ message: "別の画面で並び順が変更されました。" }, { status: 409 });
    }
    // 画面は保存後に最新のボード全体を取得する。
    return new NextResponse(null, { status: 204 });
  });
}
