import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { NextResponse, type NextRequest } from "next/server";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";

export async function GET(request: NextRequest) {
  // ブラウザが送ってきたCookieから、社員用トークンを取り出す。
  const token = request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value;

  // トークンに対応する有効なセッションをDBから探す。
  const session = await findActiveEmployeeSession(token);
  const authenticated = session !== null;

  // 有効なら200、見つからなければ401を返す。
  return NextResponse.json(
    { authenticated },
    {
      status: authenticated ? 200 : 401,
      headers: { "Cache-Control": "no-store" }, // 古いログイン状態を使い回さない。
    },
  );
}
