import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import type { TeamListResponse } from "@team-task-board/contracts/teams";
import { NextResponse, type NextRequest } from "next/server";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";
import { listTeamsForEmployee } from "@/platform/teams/list-teams-for-employee";

export async function GET(request: NextRequest) {
  // Cookieから、ログイン中の社員を確認する。
  const token = request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value;
  const session = await findActiveEmployeeSession(token);

  // 社員ごとの一覧なので、応答をキャッシュに保存させない。
  const headers = { "Cache-Control": "no-store" };

  if (!session) {
    return NextResponse.json(
      { message: "ログインしてください。" },
      { status: 401, headers },
    );
  }

  // セッションで確認した社員IDを使って、本人の所属チームを取得する。
  const teams = await listTeamsForEmployee(session.employeeId);

  return NextResponse.json({ teams } satisfies TeamListResponse, { headers });
}
