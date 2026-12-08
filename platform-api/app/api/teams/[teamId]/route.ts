import { NextResponse, type NextRequest } from "next/server";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";
import { findTeamForEmployee } from "@/platform/teams/list-teams-for-employee";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string }> },
) {
  const headers = { "Cache-Control": "no-store" };

  // Cookieからログイン中の社員を確認する。
  const token = request.cookies.get("task_board_employee_session")?.value;
  const session = await findActiveEmployeeSession(token);

  if (!session) {
    return NextResponse.json(
      { message: "ログインしてください。" },
      { status: 401, headers },
    );
  }

  // URLの [teamId] に入った値を取り出し、UUIDの形式なら検索する。
  const { teamId } = await params;
  const team = UUID_PATTERN.test(teamId)
    ? await findTeamForEmployee(session.employeeId, teamId)
    : null;

  // チーム自体がない場合も、本人が所属していない場合も404。
  if (!team) {
    return NextResponse.json(
      { message: "チームが見つかりません。" },
      { status: 404, headers },
    );
  }

  return NextResponse.json({ team }, { headers });
}