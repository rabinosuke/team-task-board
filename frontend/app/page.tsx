import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";

export default function HomePage() {
  // セッション確認を待つ間に表示する内容。
  return (
    <Suspense fallback={<p>ログイン状態を確認中…</p>}>
      <TeamListPage />
    </Suspense>
  );
}

async function TeamListPage() {
  // ブラウザから届いた社員用Cookieを読む。
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get("task_board_employee_session");

  if (!sessionCookie) {
    redirect("/login");
  }

  const origin = process.env.PLATFORM_API_ORIGIN;
  if (!origin) {
    throw new Error("PLATFORM_API_ORIGIN is required");
  }

  // Next.jsサーバーから認証APIにCookieを渡し、毎回セッションを確認する。
  const response = await fetch(new URL("/api/auth/session", origin), {
    headers: {
      Cookie: `${sessionCookie.name}=${encodeURIComponent(sessionCookie.value)}`,
    },
    cache: "no-store",
  });

  if (response.status === 401) {
    redirect("/login");
  }
  if (response.status !== 200) {
    throw new Error("セッションの確認に失敗しました");
  }

  // セッションが有効な場合だけ、チーム一覧の見出しを表示する。
  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-2xl font-bold">チーム一覧</h1>
    </main>
  );
}