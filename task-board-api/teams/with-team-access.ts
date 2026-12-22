import type { CurrentEmployee } from "@team-task-board/contracts/auth";
import type { TeamSummary } from "@team-task-board/board-contracts/teams";
import { isUuid } from "@team-task-board/validation";
import { NextResponse, type NextRequest } from "next/server";
import { withEmployeeSession } from "../platform/with-employee-session";
import { findTeamForEmployee } from "./list-teams-for-employee";

// チーム詳細・ボード取得時の共通処理。
export function withTeamAccess<T>(
  request: NextRequest,
  params: Promise<{ teamId: string }>,
  resourceName: string,

  // データを取得できない場合はnullも返せるようにする。
  load: (employee: CurrentEmployee, team: TeamSummary) =>
    T | null | Promise<T | null>,
) {
  // ログイン中の社員を確認する。
  return withEmployeeSession(request, resourceName, async (employee) => {

    // URLからチームIDを取得する。
    const { teamId } = await params;

    // UUIDの形式とチームへの所属を確認する。
    const team = isUuid(teamId)
      ? await findTeamForEmployee(employee, teamId)
      : null;

    // 所属している場合だけデータ取得処理を実行する。
    const result = team
      ? await load(employee, team)
      : null;

    // 未所属・脱退済み・取得中に所属を失った場合。
    if (result === null) {
      return NextResponse.json(
        { message: "チームが見つかりません。" },
        { status: 404 },
      );
    }

    // 取得したデータをJSON形式で返す。
    return NextResponse.json(result);
  });
}