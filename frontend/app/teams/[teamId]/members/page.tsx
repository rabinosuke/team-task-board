import { Suspense } from "react";
import Link from "next/link";
import { getTeamMembers } from "@/lib/task-board/teams-api";
import TeamViewError from "../team-view-error";
import MembersView from "./members-view";

type Props = { params: Promise<{ teamId: string }> };

export default function Page({ params }: Props) {
  return (
    <Suspense fallback={<p className="p-6">メンバー管理を読み込み中…</p>}>
      <Members params={params} />
    </Suspense>
  );
}

async function Members({ params }: Props) {
  const { teamId } = await params;
  const result = await getTeamMembers(teamId);
  if (!result || result === "not-found") return <TeamViewError reason={result} />;
  if (result === "forbidden") return (
    <main className="mx-auto max-w-xl space-y-4 p-8">
      <h1 className="text-xl font-bold">チームリーダーのみ設定できます。</h1>
      <Link href={`/teams/${teamId}/board`} prefetch={false} className="underline">ボードに戻る</Link>
    </main>
  );
  return <MembersView key={result.team.teamId + "/" + result.team.viewerEmployeeId} initial={result} />;
}
