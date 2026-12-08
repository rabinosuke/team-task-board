import { Suspense } from "react";
import { getTeams } from "@/lib/platform/teams-api";

export default function HomePage() {
  // セッション確認を待つ間に表示する内容。
  return (
    <Suspense fallback={<p>ログイン状態を確認中…</p>}>
      <TeamListPage />
    </Suspense>
  );
}

async function TeamListPage() {
  const teams = await getTeams();

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-2xl font-bold">チーム一覧</h1>

      {teams.length === 0 ? (
        <p className="mt-4">まだチームに配属されていません</p>
      ) : (
        <ul className="mt-4 space-y-2">
          {teams.map((team) => (
            <li key={team.teamId}>
              {team.name}（{team.role === "leader" ? "リーダー" : "メンバー"}）
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}