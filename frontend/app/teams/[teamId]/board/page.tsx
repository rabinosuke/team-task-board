import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTeam } from "@/lib/platform/teams-api";

type WorkStatus = "todo" | "in_progress" | "done";

const BOARD_COLUMNS: { workStatus: WorkStatus; label: string }[] = [
  { workStatus: "todo", label: "未着手" },
  { workStatus: "in_progress", label: "作業中" },
  { workStatus: "done", label: "完了" },
];

type BoardTicket = {
  id: string;
  workStatus: WorkStatus;
  title: string;
  assigneeName: string | null;
  dueDate: string | null;
};

const SAMPLE_TICKETS: BoardTicket[] = [
  {
    id: "sample-1",
    workStatus: "todo",
    title: "入力項目を整理する",
    assigneeName: null,
    dueDate: null,
  },
  {
    id: "sample-2",
    workStatus: "in_progress",
    title: "ボード画面を作る",
    assigneeName: "佐藤",
    dueDate: "2026-12-18",
  },
  {
    id: "sample-3",
    workStatus: "done",
    title: "チーム一覧を作る",
    assigneeName: "田中",
    dueDate: null,
  },
];

type BoardPageProps = {
  params: Promise<{ teamId: string }>;
};

export default function BoardPage({ params }: BoardPageProps) {
  return (
    <Suspense fallback={<p>チーム情報を読み込み中…</p>}>
      <BoardContent params={params} />
    </Suspense>
  );
}

async function BoardContent({ params }: BoardPageProps) {
  const { teamId } = await params;
  const team = await getTeam(teamId);

  if (!team) {
    notFound();
  }

  return (
    <main className="mx-auto max-w-6xl px-6 py-12">
      <h1 className="text-2xl font-bold">{team.name}</h1>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {BOARD_COLUMNS.map((column) => {
          const tickets = SAMPLE_TICKETS.filter(
            (ticket) => ticket.workStatus === column.workStatus,
          );

          return (
            <section key={column.workStatus} className="min-h-40 rounded-lg border p-4">
              <h2 className="font-semibold">{column.label}</h2>

              <ul className="mt-3 space-y-2">
                {tickets.map((ticket) => (
                  <li key={ticket.id} className="rounded border p-3">
                    <h3 className="font-medium">{ticket.title}</h3>
                    <p className="text-sm">担当者：{ticket.assigneeName ?? "未割当"}</p>
                    <p className="text-sm">期限：{ticket.dueDate ?? "期限なし"}</p>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </main>
  );
}