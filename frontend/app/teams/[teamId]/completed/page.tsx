import Link from "next/link";
import { Suspense } from "react";
import TeamViewError from "../team-view-error";
import { TeamRoleBadge } from "@/app/team-role";
import { getCompletedTickets } from "@/lib/task-board/teams-api";
import CompletedTicketList from "./completed-ticket-list";

type PageProps = { params: Promise<{ teamId: string }> };

export default function CompletedPage({ params }: PageProps) {
  return (
    <Suspense fallback={<p className="p-6">完了済み一覧を読み込み中…</p>}>
      <CompletedContent params={params} />
    </Suspense>
  );
}

async function CompletedContent({ params }: PageProps) {
  const { teamId } = await params;
  const result = await getCompletedTickets(teamId);
  if (!result || result === "not-found") return <TeamViewError reason={result} />;

  const { team, tickets } = result;
  return (
    <main className="mx-auto w-full max-w-4xl px-5 py-8">
      <Link href={`/teams/${team.teamId}/board`} prefetch={false} className="text-sm underline underline-offset-4">
        ボードに戻る
      </Link>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <p className="min-w-0 font-medium wrap-anywhere">{team.name}</p>
        <TeamRoleBadge role={team.role} />
      </div>
      <CompletedTicketList
        key={`${team.teamId}-${team.viewerEmployeeId}`}
        team={team}
        tickets={tickets}
      />
    </main>
  );
}
