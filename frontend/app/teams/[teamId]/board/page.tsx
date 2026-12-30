import Link from "next/link";
import { Suspense } from "react";
import TeamScreen from "@/app/team-screen";
import TeamViewError from "../team-view-error";
import { getBoard } from "@/lib/task-board/teams-api";
import TicketBoard from "./ticket-board";

type BoardPageProps = {
  params: Promise<{ teamId: string }>;
};

export default function BoardPage({ params }: BoardPageProps) {
  return (
    <Suspense fallback={<p className="p-6">ボードを読み込み中…</p>}>
      <BoardContent params={params} />
    </Suspense>
  );
}

async function BoardContent({ params }: BoardPageProps) {
  const { teamId } = await params;
  const board = await getBoard(teamId);
  if (!board || board === "not-found") return <TeamViewError reason={board} />;

  return (
    <TeamScreen>
      <main className="mx-auto w-full max-w-6xl px-5 py-8">
        <Link href="/" className="text-sm underline underline-offset-4">チーム一覧に戻る</Link>
        {/* 同じチームの再取得では選択を保ち、チームや本人が変わったら初期化する。 */}
        <TicketBoard
          key={`${board.team.teamId}-${board.team.viewerEmployeeId}`}
          team={board.team}
          columns={board.columns}
        />
      </main>
    </TeamScreen>
  );
}
