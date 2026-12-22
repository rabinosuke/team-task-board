import type { CurrentEmployee } from "@team-task-board/contracts/auth";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentEmployee } from "./get-current-employee";

// 一覧・詳細・ボードの共通の入口。リクエストごとに一度だけ本人を照合する。
export async function withEmployeeSession(
  request: NextRequest,
  resourceName: string,
  load: (employee: CurrentEmployee) => Promise<NextResponse>,
) {
  let response: NextResponse;
  try {
    const employee = await getCurrentEmployee(request);
    if (!employee) {
      response = NextResponse.json({ message: "ログインしてください。" }, { status: 401 });
    } else {
      // DB障害も同じ場所で処理できるように、ここで検索完了を待つ。
      response = await load(employee);
    }
  } catch (error) {
    console.error(`${resourceName}の取得に失敗しました。`, error);
    response = NextResponse.json(
      { message: `現在${resourceName}を取得できません。時間をおいて再度お試しください。` },
      { status: 503 },
    );
  }

  // 成功・失敗ともに社員ごとの結果をキャッシュさせない。
  response.headers.set("Cache-Control", "no-store");
  return response;
}
