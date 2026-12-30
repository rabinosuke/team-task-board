import type { CurrentEmployee } from "@team-task-board/contracts/auth";
import type { TeamSummary } from "@team-task-board/board-contracts/teams";
import { getDb } from "@team-task-board/db-client";
import { readSnapshot } from "../db/read-snapshot";
import { isUuid } from "@team-task-board/validation";
import { NextResponse, type NextRequest } from "next/server";
import { withEmployeeSession } from "../platform/with-employee-session";
import { findTeamForEmployee } from "./list-teams-for-employee";

type Params = Promise<{ teamId: string }>;
type Reader = Pick<ReturnType<typeof getDb>, "select">;

// 更新・添付取得などの入口。更新時は各処理のロック取得後にも権限を検査する。
export function withTeamAccess<T>(
  request: NextRequest, params: Params, resourceName: string,
  load: (employee: CurrentEmployee, team: TeamSummary) => T | null | Promise<T | null>,
  notFoundMessage?: string,
) {
  return teamResponse<T>(request, params, resourceName, async (employee, teamId) => {
    const team = await findTeamForEmployee(employee, teamId);
    return team ? load(employee, team) : null;
  }, notFoundMessage);
}

// 役割と、その役割で可能な操作を同時に返す一覧は、所属確認から同じ時点で読む。
export function withTeamSnapshot<T>(
  request: NextRequest, params: Params, resourceName: string,
  load: (employee: CurrentEmployee, team: TeamSummary, db: Reader) => Promise<T | null>,
) {
  return teamResponse<T>(request, params, resourceName, (employee, teamId) =>
    getDb().transaction(async tx => {
      const team = await findTeamForEmployee(employee, teamId, tx);
      return team ? load(employee, team, tx) : null;
    }, readSnapshot));
}

function teamResponse<T>(
  request: NextRequest, params: Params, resourceName: string,
  load: (employee: CurrentEmployee, teamId: string) => Promise<T | null>,
  notFoundMessage = "チームが見つかりません。",
) {
  return withEmployeeSession(request, resourceName, async employee => {
    const { teamId } = await params;
    const result = isUuid(teamId) ? await load(employee, teamId) : null;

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