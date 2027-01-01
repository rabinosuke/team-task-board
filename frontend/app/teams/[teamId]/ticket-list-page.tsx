"use client";

import Link from "next/link";
import { useCallback } from "react";
import { TeamRoleBadge } from "@/app/team-role";
import { TeamName } from "../team-name";
import { fetchTicketList, type ListSource } from "../my-teams";
import VerifiedTeamScreen from "../verified-team-screen";
import RequestList from "./requests/request-list";
import TicketList from "./ticket-list";

type Props = { teamId: string; source: ListSource };

export default function TicketListPage({ teamId, source }: Props) {
  const load = useCallback((signal: AbortSignal) => fetchTicketList(teamId, source, signal), [teamId, source]);
  return (
    <VerifiedTeamScreen load={load}>
      {result => {
        const { team } = result;
        return (
          <main className="mx-auto w-full max-w-4xl px-5 py-8">
            <Link href={`/teams/${team.teamId}/board`} prefetch={false} className="text-sm underline underline-offset-4">
              ボードに戻る
            </Link>
            <div className="mt-6 flex items-center gap-3">
              <p className="min-w-0 font-medium wrap-anywhere"><TeamName name={team.name} /></p>
              <TeamRoleBadge role={team.role} />
            </div>
            {"canReview" in result ? (
              <RequestList key={team.viewerEmployeeId + "/" + result.canReview} {...result} />
            ) : (
              <TicketList key={team.viewerEmployeeId} {...result} />
            )}
          </main>
        );
      }}
    </VerifiedTeamScreen>
  );
}
