"use client";

import Link from "next/link";
import type { TeamListResponse } from "@team-task-board/board-contracts/teams";
import { TeamRoleBadge } from "../team-role";
import { TeamName } from "./team-name";
import { labelTeams } from "./team-list";
import { CreationNotice } from "./creation-notice";
import { fetchMyTeams } from "./my-teams";
import VerifiedTeamScreen from "./verified-team-screen";

export default function TeamListScreen({ reviewing = false }: { reviewing?: boolean }) {
  return (
    <VerifiedTeamScreen load={fetchMyTeams} reviewing={reviewing}>
      {result => <TeamList result={result} />}
    </VerifiedTeamScreen>
  );
}

function TeamList({ result }: { result: TeamListResponse }) {
  const { permissions, viewerEmployeeId } = result;
  const teams = labelTeams(result.teams);

  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-12">
      <h1 className="text-2xl font-bold">チーム一覧</h1>
      <CreationNotice key={viewerEmployeeId} viewer={viewerEmployeeId} rows={teams} />

      {/* 所属が0件でも会社管理者は社員管理を開ける。 */}
      {(permissions.isCompanyAdmin || permissions.canCreateTeam) && (
        <div className="mt-4 flex flex-wrap gap-3 text-sm">
          {permissions.isCompanyAdmin && (
            <a href="/employees" className="rounded-lg border border-sky-700 px-4 py-2 font-semibold text-sky-800 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-950">
              社員管理
            </a>
          )}
          {permissions.canCreateTeam && (
            <a href="/teams/new" className="inline-flex items-center gap-2 rounded-lg bg-sky-800 px-4 py-2 font-semibold text-white hover:bg-sky-900">
              <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M10 3v14M3 10h14" />
              </svg>
              チームを作成
            </a>
          )}
        </div>
      )}

      {teams.length === 0 ? (
        <p className="mt-6">まだチームに配属されていません</p>
      ) : (
        <ul className="mt-6 divide-y divide-slate-200 dark:divide-slate-700">
          {teams.map((team) => (
            <li key={team.teamId} className="flex flex-wrap items-center gap-3 py-5">
              <span className="min-w-0 font-medium"><TeamName name={team.name} /></span>
              {team.code && <span className="min-w-0 font-mono text-xs wrap-anywhere">識別番号 {team.code}</span>}
              <TeamRoleBadge role={team.role} />
              <Link
                href={`/teams/${team.teamId}/board`}
                className="ml-auto rounded-lg bg-sky-800 px-4 py-2 text-sm font-medium text-white hover:bg-sky-900"
                aria-label={team.name + (team.code ? "（識別番号 " + team.code + "）" : "") + "のボードを開く"}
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
