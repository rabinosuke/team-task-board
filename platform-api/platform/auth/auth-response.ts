import { NextResponse } from "next/server";

// 認証情報の誤りは各処理が401を返す。依存先の障害は503として扱う。
export async function authResponse(run: () => Promise<NextResponse>) {
  try {
    const response = await run();
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    console.error("認証処理で障害が発生しました。");
    return NextResponse.json(
      { message: "現在ログイン状態を確認できません。時間をおいて再度お試しください。" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
