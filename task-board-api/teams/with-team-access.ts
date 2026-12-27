import type { CurrentEmployee } from "@team-task-board/contracts/auth";
import type { TeamSummary } from "@team-task-board/board-contracts/teams";
import { isUuid } from "@team-task-board/validation";
import { NextResponse, type NextRequest } from "next/server";
import { withEmployeeSession } from "../platform/with-employee-session";
import { findTeamForEmployee } from "./list-teams-for-employee";

// チーム・ボード・チケット・添付の操作に共通する所属確認。
export function withTeamAccess<T>(
  request: NextRequest,
  params: Promise<{ teamId: string }>,
  resourceName: string,

  // 所属を確認した後に実行する処理。
  load: (employee: CurrentEmployee, team: TeamSummary) =>
    T | null | Promise<T | null>,

  // 404の場合に表示するメッセージ。
  // 省略した場合は従来のメッセージを使う。
  notFoundMessage = "チームが見つかりません。",
) {
  // ログイン中の社員を確認する。
  return withEmployeeSession(request, resourceName, async (employee) => {

    // URLからチームIDを取得する。
    const { teamId } = await params;

    // UUIDの形式とチームへの所属を確認する。
    const team = isUuid(teamId)
      ? await findTeamForEmployee(employee, teamId)
      : null;

    // 所属している場合だけデータを取得する。
    const result = team
      ? await load(employee, team)
      : null;

    // 所属を確認できない場合や取得対象がない場合。
    if (result === null) {
      return NextResponse.json(
        { message: notFoundMessage },
        { status: 404 },
      );
    }

    // ダウンロードや担当変更のように個別の応答を作った場合は、そのまま返す。
    if (result instanceof NextResponse) return result;

    // 取得したデータをJSON形式で返す。
    return NextResponse.json(result);
  });
}