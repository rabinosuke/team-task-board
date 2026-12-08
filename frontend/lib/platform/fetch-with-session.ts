import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export async function fetchPlatformWithSession(path: `/api/${string}`) {
  // ブラウザから届いた社員用Cookieを読む。
  const sessionCookie = (await cookies()).get("task_board_employee_session");
  if (!sessionCookie) {
    redirect("/login");
  }

  const origin = process.env.PLATFORM_API_ORIGIN;
  if (!origin) {
    throw new Error("PLATFORM_API_ORIGIN is required");
  }

  // フロントのNext.jsサーバーから、Cookieを添えてAPIを呼ぶ。
  const response = await fetch(new URL(path, origin), {
    headers: {
      Cookie: `${sessionCookie.name}=${encodeURIComponent(sessionCookie.value)}`,
    },
    cache: "no-store",
  });

  // セッション切れならログイン画面に戻す。
  if (response.status === 401) {
    redirect("/login");
  }

  return response;
}