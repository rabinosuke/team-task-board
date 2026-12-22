import Link from "next/link";
import { Suspense } from "react";
import { getTeams } from "@/lib/task-board/teams-api";
import { RequestError } from "./request-error";
import { TeamRoleBadge } from "./team-role";

export default function HomePage() {
  return (
    <Suspense fallback={<p className="p-6">チーム一覧を読み込み中…</p>}>
      <TeamListPage />
    </Suspense>
  );
}

async function TeamListPage() {
  const result = await getTeams();
  if (!result) return <RequestError />;
  const { teams, permissions } = result;

  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-12">
      <h1 className="text-2xl font-bold">チーム一覧</h1>

      {/* 所属が0件でも表示する。遷移先の実装までは操作できないことを明示する。 */}
      {(permissions.isCompanyAdmin || permissions.canCreateTeam) && (
        <div className="mt-4 flex flex-wrap gap-3 text-sm">
          {permissions.isCompanyAdmin && (
            <button type="button" disabled className="rounded border px-3 py-2 opacity-70">
              社員管理（準備中）
            </button>
          )}
          {permissions.canCreateTeam && (
            <button type="button" disabled className="rounded border px-3 py-2 opacity-70">
              チームを作成（準備中）
            </button>
          )}
        </div>
      )}

      {teams.length === 0 ? (
        <p className="mt-6">まだチームに配属されていません</p>
      ) : (
        <ul className="mt-6 divide-y divide-slate-200 dark:divide-slate-700">
          {teams.map((team) => (
            <li key={team.teamId} className="flex flex-wrap items-center gap-3 py-5">
              <span className="font-medium wrap-anywhere">{team.name}</span>
              <TeamRoleBadge role={team.role} />
              <Link
                href={`/teams/${team.teamId}/board`}
                className="ml-auto rounded-lg bg-sky-800 px-4 py-2 text-sm font-medium text-white hover:bg-sky-900"
                aria-label={`${team.name}のボードを開く`}
              >
                ボードを開く
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
