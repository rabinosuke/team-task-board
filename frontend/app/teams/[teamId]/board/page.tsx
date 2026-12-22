import Link from "next/link";
import { Suspense } from "react";
// チケットカードと詳細パネルを読み込む。
import TicketCard from "./ticket-card";
import { RequestError } from "@/app/request-error";
import { TeamRoleBadge } from "@/app/team-role";
import { getBoard } from "@/lib/task-board/teams-api";
// 同じフォルダにある新規起票フォームを読み込む。
import TicketForm from "./ticket-form";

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
  if (!board) return <RequestError />;

  return (
    <main className="mx-auto w-full max-w-6xl px-5 py-8">
      <Link href="/" className="text-sm underline underline-offset-4">チーム一覧に戻る</Link>
      <header className="mt-6 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold wrap-anywhere">{board.team.name}</h1>
        <TeamRoleBadge role={board.team.role} />
        {/* 直接起票または申請ができる人にだけ表示する。 */}
        {(board.team.ticketPermissions.mode === "direct" ||
          board.team.ticketPermissions.mode === "request") && (
          <div className="ml-auto">
            <TicketForm
              teamId={teamId}
              mode={board.team.ticketPermissions.mode}
              canAssign={board.team.ticketPermissions.canAssign}
              assigneeOptions={board.team.assigneeOptions}
            />
          </div>
        )}
      </header>

      {/* 列名・列順・カードの振り分けはボードAPIで確定済み。 */}
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {board.columns.map((column) => (
          <section
            key={column.workStatus}
            aria-label={column.label}
            className="min-w-0 rounded-xl bg-slate-100 p-4 dark:bg-slate-900"
          >
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="font-semibold">{column.label}</h2>
              <span className="text-sm tabular-nums text-slate-600 dark:text-slate-300">
                {column.tickets.length}件
              </span>
            </div>
            {column.tickets.length === 0 ? (
              <p className="py-5 text-center text-sm text-slate-600 dark:text-slate-300">
                チケットはありません
              </p>
            ) : (
              <ul className="space-y-3">
                {column.tickets.map((ticket) => (
                  <li key={ticket.id}><TicketCard ticket={ticket} /></li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </main>
  );
}