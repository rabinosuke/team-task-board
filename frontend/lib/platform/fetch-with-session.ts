import "server-only";
import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { fetchWithEmployeeSession } from "@team-task-board/contracts/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export async function fetchPlatformWithSession(path: `/api/${string}`) {
  // ブラウザから届いた社員用Cookieを読む。
  const sessionCookie = (await cookies()).get(EMPLOYEE_SESSION_COOKIE_NAME);
  if (!sessionCookie?.value) {
    redirect("/login");
  }

  // API通信は共通部品に任せ、画面側でログインページへの遷移を決める。
  const response = await fetchWithEmployeeSession(
    process.env.PLATFORM_API_ORIGIN,
    path,
    sessionCookie.value,
  );

  // セッション切れならログイン画面に戻す。
  if (response.status === 401) {
    redirect("/login");
  }

  return response;
}
