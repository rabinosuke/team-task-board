import Link from "next/link";
import { Suspense } from "react";
import { TeamRoleBadge } from "@/app/team-role";
import { getRequests } from "@/lib/task-board/teams-api";
import TeamScreen from "@/app/team-screen";
import TeamViewError from "../team-view-error";
import RequestList from "./request-list";

type Props = { params: Promise<{ teamId: string }> };

export default function Page({ params }: Props) {
  return (
    <Suspense fallback={<p className="p-6">起票申請を読み込み中…</p>}>
      <Requests params={params} />
    </Suspense>
  );
}

async function Requests({ params }: Props) {
  const { teamId } = await params;
  const result = await getRequests(teamId);
  if (!result || result === "not-found") return <TeamViewError reason={result} />;
  const { team } = result;

  return (
    <TeamScreen>
      <main className="mx-auto w-full max-w-4xl px-5 py-8">
        <Link href={`/teams/${teamId}/board`} prefetch={false} className="text-sm underline underline-offset-4">
          ボードに戻る
        </Link>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <p className="min-w-0 font-medium wrap-anywhere">{team.name}</p>
          <TeamRoleBadge role={team.role} />
        </div>
        <RequestList key={`${teamId}-${team.viewerEmployeeId}-${result.canReview}`} {...result} />
      </main>
    </TeamScreen>
  );
}
