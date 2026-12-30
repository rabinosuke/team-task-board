import Link from "next/link";
import { Suspense } from "react";
import TeamScreen from "@/app/team-screen";
import TeamViewError from "./team-view-error";
import { TeamRoleBadge } from "@/app/team-role";
import { getArchivedTickets, getCompletedTickets } from "@/lib/task-board/teams-api";
import TicketList from "./ticket-list";

type Props = { params: Promise<{ teamId: string }>; source: "completed" | "archived" };

export default function TicketListPage({ params, source }: Props) {
  const label = source === "archived" ? "アーカイブ一覧" : "完了済み一覧";
  return (
    <Suspense fallback={<p className="p-6">{label}を読み込み中…</p>}>
      <TicketListContent params={params} source={source} />
    </Suspense>
  );
}

async function TicketListContent({ params, source }: Props) {
  const { teamId } = await params;
  const result = source === "archived" ? await getArchivedTickets(teamId) : await getCompletedTickets(teamId);
  if (!result || result === "not-found") return <TeamViewError reason={result} />;

  const { team } = result;
  return (
    <TeamScreen>
      <main className="mx-auto w-full max-w-4xl px-5 py-8">
        <Link href={`/teams/${team.teamId}/board`} prefetch={false} className="text-sm underline underline-offset-4">
          ボードに戻る
        </Link>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <p className="min-w-0 font-medium wrap-anywhere">{team.name}</p>
          <TeamRoleBadge role={team.role} />
        </div>
        <TicketList
          key={`${source}-${team.teamId}-${team.viewerEmployeeId}`}
          source={source}
          {...result}
        />
      </main>
    </TeamScreen>
  );
}
