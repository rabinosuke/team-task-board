import type { CurrentEmployee } from "@team-task-board/contracts/auth";
import type { TeamSummary } from "@team-task-board/contracts/teams";
import { isUuid } from "@team-task-board/validation";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentEmployee } from "../platform/get-current-employee";
import { findTeamForEmployee } from "./list-teams-for-employee";

// チームを指定する参照APIの共通処理。所属確認に成功したときだけloadを呼ぶ。
// 更新操作には、別途その操作に必要な権限の確認も必要。
export async function withTeamAccess<T>(
  request: NextRequest,
  params: Promise<{ teamId: string }>,
  resourceName: string,
  load: (employee: CurrentEmployee, team: TeamSummary) => Promise<T>,
) {
  // 成功時もエラー時も、社員ごとの応答をキャッシュさせない。
  const headers = { "Cache-Control": "no-store" };

  try {
    // ログイン確認を先に行う。チームIDも不正なときは401を優先する。
    const employee = await getCurrentEmployee(request);
    if (employee === null) {
      return NextResponse.json(
        { message: "ログインしてください。" },
        { status: 401, headers },
      );
    }

    // 形式が違うIDならDBを検索しない。他社・未所属・脱退済みも同じ404で扱う。
    const { teamId } = await params;
    const team = isUuid(teamId) ? await findTeamForEmployee(employee, teamId) : null;
    if (team === null) {
      return NextResponse.json(
        { message: "チームが見つかりません。" },
        { status: 404, headers },
      );
    }

    // 個別の検索もtry内で待ち、DB障害が起きた場合は503を返す。
    const data = await load(employee, team);
    return NextResponse.json(data, { status: 200, headers });
  } catch (error) {
    console.error(`${resourceName}情報の取得に失敗しました。`, error);
    return NextResponse.json(
      { message: `現在${resourceName}を取得できません。時間をおいて再度お試しください。` },
      { status: 503, headers },
    );
  }
}
