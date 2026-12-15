import { EMPLOYEE_SESSION_COOKIE_NAME, type EmployeeSessionResponse } from "@team-task-board/contracts/auth";
import { NextResponse, type NextRequest } from "next/server";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";

export async function GET(request: NextRequest) {
  // ボードAPIが転送したCookieから、社員用のセッショントークンを取り出す。
  const token = request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value;

  // 社員ごとのログイン状態なので、応答をキャッシュに保存させない。
  const headers = { "Cache-Control": "no-store" };

  try {
    // 先ほど作った関数で、有効なセッションに対応する社員を取得する。
    const viewer = await findActiveEmployeeSession(token);

    if (viewer === null) {
      return NextResponse.json(
        { message: "ログインしてください。" },
        { status: 401, headers },
      );
    }

    // viewer には employeeId・companyId・isCompanyAdmin が入っている。
    return NextResponse.json({ viewer } satisfies EmployeeSessionResponse, { status: 200, headers });
  } catch (error) {
    // DB障害などで確認できなかった場合は、一時エラーとして返す。
    console.error("社員セッションの照合に失敗しました。", error);

    return NextResponse.json(
      { message: "現在ログイン状態を確認できません。" },
      { status: 503, headers },
    );
  }
}
