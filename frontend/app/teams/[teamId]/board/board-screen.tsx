"use client";

import Link from "next/link";
import { useCallback } from "react";
import { fetchBoard } from "../../my-teams";
import VerifiedTeamScreen from "../../verified-team-screen";
import TicketBoard from "./ticket-board";

export default function BoardScreen({ teamId }: { teamId: string }) {
  const load = useCallback((signal: AbortSignal) => fetchBoard(teamId, signal), [teamId]);

  return (
    <VerifiedTeamScreen load={load}>
      {board => (
        <main className="mx-auto w-full max-w-6xl px-5 py-8">
          <Link href="/" className="text-sm underline underline-offset-4">チーム一覧に戻る</Link>
          {/* 同じ本人が再確認したときだけ、下書き・選択・絞り込みを保つ。 */}
          <TicketBoard key={board.team.viewerEmployeeId} team={board.team} columns={board.columns} />
        </main>
      )}
    </VerifiedTeamScreen>
  );
}
