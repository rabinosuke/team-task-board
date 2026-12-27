import "server-only";
import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { fetchWithEmployeeSession } from "@team-task-board/contracts/server";
import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";

export async function fetchBoardWithSession(path: `/api/${string}`): Promise<Response | null> {
  // ブラウザから届いた社員用Cookieを読む。
  const sessionCookie = (await cookies()).get(EMPLOYEE_SESSION_COOKIE_NAME);
  if (!sessionCookie?.value) {
    redirect("/login");
  }

  // API通信は共通部品に任せ、画面側でログインページへの遷移を決める。
  let response: Response;
  try {
    response = await fetchWithEmployeeSession(
      process.env.TASK_BOARD_API_ORIGIN,
      path,
      sessionCookie.value,
    );
  } catch (error) {
    // 事前描画の中断はNext.jsに返し、APIの通信失敗として扱わない。
    unstable_rethrow(error);
    console.error("ボードAPIに接続できませんでした。", error);
    return null;
  }

  // セッション切れならログイン画面に戻す。
  if (response.status === 401) {
    redirect("/login");
  }

  return response;
}
