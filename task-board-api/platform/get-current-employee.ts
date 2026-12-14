import type { NextRequest } from "next/server";
// 共通基盤APIが、ログイン中の社員について返す情報。
type CurrentEmployee = {
  employeeId: string;      // 社員の内部ID
  companyId: string;       // その社員が所属する会社の内部ID
  isCompanyAdmin: boolean; // 会社管理者なら true、一般社員なら false
};
export async function getCurrentEmployee(
  request: NextRequest,
): Promise<CurrentEmployee | null> {
  // ボードAPIに届いたリクエストから、社員用Cookieを1つ取り出す。
  const cookie = request.cookies.get("task_board_employee_session");
  if (!cookie?.value) {
    return null;
  }

  // Composeで設定した共通基盤APIの住所を読む。
  const origin = process.env.PLATFORM_API_ORIGIN;
  if (!origin) {
    throw new Error("PLATFORM_API_ORIGIN is required");
  }

  // 社員用Cookieだけを共通基盤APIに渡し、ログイン状態を照合してもらう。
  const url = new URL("/internal/employee-session", origin);
  const response = await fetch(url, {
    method: "GET",
    headers: {
      Cookie: `${cookie.name}=${encodeURIComponent(cookie.value)}`,
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
  });

  // セッションが期限切れ・無効なら、ログイン中の社員はいない。
  if (response.status === 401) {
    return null;
  }

  // 共通基盤APIの障害なら、呼び出し元にエラーを伝える。
  if (response.status !== 200) {
    throw new Error(`社員セッションの照合に失敗しました (${response.status})`);
  }

  // 成功すると { viewer: { employeeId, companyId, isCompanyAdmin } } が届く。
  const body = await response.json();
  const viewer = body?.viewer;
  if (
    typeof viewer?.employeeId !== "string" ||
    typeof viewer?.companyId !== "string" ||
    typeof viewer?.isCompanyAdmin !== "boolean"
  ) {
    throw new Error("社員セッションの応答形式が正しくありません");
  }

  return {
    employeeId: viewer.employeeId,
    companyId: viewer.companyId,
    isCompanyAdmin: viewer.isCompanyAdmin,
  };
}