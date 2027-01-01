import { authResponse } from "@/platform/auth/auth-response";
import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { NextResponse } from "next/server";
import { createLoginSession } from "@/platform/auth/create-employee-session";

export function POST(request: Request) {
  return authResponse(() => login(request));
}

async function login(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { message: "JSONの形式を確認してください。" },
      { status: 400 },
    );
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { message: "ログイン情報をJSONオブジェクトで送ってください。" },
      { status: 400 },
    );
  }

  const { companyId, employeeId, password } =
    body as Record<string, unknown>;

  if (
    typeof companyId !== "string" || companyId === "" ||
    typeof employeeId !== "string" || employeeId === "" ||
    typeof password !== "string" || password === ""
  ) {
    return NextResponse.json(
      { message: "会社ID・社員ID・パスワードを入力してください。" },
      { status: 400 },
    );
  }
  // 画面から受け取った会社ID・社員ID・パスワードで認証する。
  const session = await createLoginSession(
    companyId,
    employeeId,
    password,
  );

  // 認証できなかった場合は、画面に共通のエラーメッセージを返す。
  if (session === null) {
    return NextResponse.json(
      { message: "会社ID・社員ID・パスワードを確認してください。" },
      { status: 401 },
    );
  }

  const { token, expiresAt } = session;

  // HTTP 200の成功応答を作る。
  const response = NextResponse.json({ ok: true });

  // 社員用のCookieにトークンを入れる。
  response.cookies.set(EMPLOYEE_SESSION_COOKIE_NAME, token, {
    httpOnly: true, // ブラウザのJavaScriptから読み取れないようにする。
    secure: process.env.NODE_ENV === "production", // 本番ではHTTPSで送る。
    sameSite: "lax", // 別サイトからのリクエストでCookieが送られる条件を絞る。
    path: "/", // このサイト全体でCookieを使えるようにする。
    expires: expiresAt, // DBのセッションと同じ時刻に期限切れにする。
  });

  return response;
}
