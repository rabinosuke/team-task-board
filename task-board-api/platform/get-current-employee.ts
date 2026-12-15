import type { NextRequest } from "next/server";
import {
  EMPLOYEE_SESSION_COOKIE_NAME,
  readCurrentEmployee,
  type CurrentEmployee,
} from "@team-task-board/contracts/auth";
import { fetchWithEmployeeSession } from "@team-task-board/contracts/server";

export async function getCurrentEmployee(
  request: NextRequest,
): Promise<CurrentEmployee | null> {
  // ボードAPIに届いたリクエストから、社員用Cookieを1つ取り出す。
  const cookie = request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME);
  if (!cookie?.value) {
    return null;
  }

  // 社員用のCookieだけを共通基盤へ送り、ログイン状態を確認する。
  const response = await fetchWithEmployeeSession(
    process.env.PLATFORM_API_ORIGIN,
    "/internal/employee-session",
    cookie.value,
  );

  // セッションが期限切れ・無効なら、ログイン中の社員はいない。
  if (response.status === 401) {
    return null;
  }

  // 共通基盤APIの障害なら、呼び出し元にエラーを伝える。
  if (response.status !== 200) {
    throw new Error(`社員セッションの照合に失敗しました (${response.status})`);
  }

  // 成功した応答の形式を確認して、社員情報だけを取り出す。
  return readCurrentEmployee(await response.json());
}
