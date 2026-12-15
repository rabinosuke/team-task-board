import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import type { TeamResponse } from "@team-task-board/contracts/teams";
import { isUuid } from "@team-task-board/validation";
import { NextResponse, type NextRequest } from "next/server";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";
import { findTeamForEmployee } from "@/platform/teams/list-teams-for-employee";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string }> },
) {
  const headers = { "Cache-Control": "no-store" };

  // Cookieからログイン中の社員を確認する。
  const token = request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value;
  const session = await findActiveEmployeeSession(token);

  if (!session) {
    return NextResponse.json(
      { message: "ログインしてください。" },
      { status: 401, headers },
    );
  }

  // URLの [teamId] に入った値を取り出し、UUIDの形式なら検索する。
  const { teamId } = await params;
  const team = isUuid(teamId)
    ? await findTeamForEmployee(session.employeeId, teamId)
    : null;

  // チーム自体がない場合も、本人が所属していない場合も404。
  if (!team) {
    return NextResponse.json(
      { message: "チームが見つかりません。" },
      { status: 404, headers },
    );
  }

  return NextResponse.json({ team } satisfies TeamResponse, { headers });
}
