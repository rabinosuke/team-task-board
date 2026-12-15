import type { BoardResponse } from "@team-task-board/contracts/tickets";
import { isUuid } from "@team-task-board/validation";

// Next.jsが提供するリクエストとレスポンスの機能。
import {
  NextResponse,      // JSONデータやHTTPステータスを返す。
  type NextRequest,  // 受け取ったリクエストの型。
} from "next/server";

// 共通基盤APIに問い合わせて、ログイン中の社員情報を取得する。
import { getCurrentEmployee } from "../../../../../platform/get-current-employee";

// ログイン中の社員が指定されたチームに所属しているか確認する。
import { findTeamForEmployee } from "../../../../../teams/list-teams-for-employee";

// 指定されたチームのボードに表示するチケット一覧を取得する。
import { listTicketsForBoard } from "../../../../../tickets/list-tickets-for-board";

// ボード画面に表示するチーム情報とチケット一覧を取得する。
export async function GET(
  // フロントから送られてきたリクエスト情報。
  request: NextRequest,

  // URLに含まれるチームIDを受け取る。
  { params }: { params: Promise<{ teamId: string }> },
) {
  // 社員ごとの情報なので、応答をキャッシュに保存させない。
  const headers = { "Cache-Control": "no-store" };

  try {
    // ========================================
    // ③ ログイン状態を確認する
    // ========================================

    // リクエストに含まれるCookieを使って、
    // 共通基盤APIにログイン中の社員情報を問い合わせる。
    // 処理が完了するまで待ち、結果をemployeeに格納する。
    const employee = await getCurrentEmployee(request);

    // Cookieが存在しない場合や、セッションが無効な場合。
    if (employee === null) {

      // HTTPステータス401とエラーメッセージを返す。
      // returnした時点でGET関数の処理は終了する。
      return NextResponse.json(
        { message: "ログインしてください。" },
        { status: 401, headers },
      );
    }

    // ========================================
    // ④ チームIDの形式と社員の所属を確認する
    // ========================================

    // URLの [teamId] に入ったチームIDを取得する。
    const { teamId } = await params;

    // チームIDがUUIDの形式になっているか確認する。
    // 正しい場合は、ログイン中の社員が所属しているチームを検索する。
    // 形式が不正な場合は、DBを検索せずにnullを設定する。
    const team = isUuid(teamId)
      ? await findTeamForEmployee(employee, teamId)
      : null;

    // チーム情報が取得できなかった場合。
    // 以下の条件はすべて同じ404を返す。
    // ・チームIDの形式が不正
    // ・チームが存在しない
    // ・別会社のチーム
    // ・本人が所属していない
    // ・すでに脱退している
    if (team === null) {
      return NextResponse.json(
        { message: "チームが見つかりません。" },
        { status: 404, headers },
      );
    }

    // ⑤ 所属が確認できたチームの表示対象チケットを検索する。
    const tickets = await listTicketsForBoard(employee, teamId);

    // 0件でもチームは開ける。チケットは空の配列で返す。
    const board: BoardResponse = { team, tickets };
    return NextResponse.json(board, { status: 200, headers });
  } catch (error) {
    // 共通基盤APIの通信障害などで例外が発生した場合。
    // サーバー側のログにエラー内容を出力する。
    console.error("ボード情報の取得に失敗しました。", error);

    // HTTPステータス503を返す。
    return NextResponse.json(
      { message: "現在ボードを取得できません。時間をおいて再度お試しください。" },
      { status: 503, headers },
    );
  }
}
