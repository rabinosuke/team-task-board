import { WORK_STATUSES, type BoardTicket, type WorkStatus } from "@team-task-board/contracts/tickets";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTeam } from "@/lib/platform/teams-api";

// フェーズを追加した際に、日本語の表示名の付け忘れを型チェックで検出する。
const WORK_STATUS_LABELS: Record<WorkStatus, string> = {
  todo: "未着手",
  in_progress: "作業中",
  done: "完了",
};

// 表示名は画面用のデータ。APIから届く担当者の内部IDと区別する。
type BoardCard = BoardTicket & { assigneeName: string | null };

const SAMPLE_TICKETS: BoardCard[] = [
  {
    id: "sample-1",
    workStatus: "todo",
    title: "入力項目を整理する",
    assigneeEmployeeId: null,
    assigneeName: null,
    dueDate: null,
  },
  {
    id: "sample-2",
    workStatus: "in_progress",
    title: "ボード画面を作る",
    assigneeEmployeeId: "sample-employee-1",
    assigneeName: "佐藤",
    dueDate: "2026-12-18",
  },
  {
    id: "sample-3",
    workStatus: "done",
    title: "チーム一覧を作る",
    assigneeEmployeeId: "sample-employee-2",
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
        {WORK_STATUSES.map((workStatus) => {
          const tickets = SAMPLE_TICKETS.filter(
            (ticket) => ticket.workStatus === workStatus,
          );

          return (
            <section key={workStatus} className="min-h-40 rounded-lg border p-4">
              <h2 className="font-semibold">{WORK_STATUS_LABELS[workStatus]}</h2>

              <ul className="mt-3 space-y-2">
                {tickets.map((ticket) => (
                  <li key={ticket.id} className="rounded border p-3">
                    <h3 className="font-medium">{ticket.title}</h3>
                    <p className="text-sm">担当者：{ticket.assigneeEmployeeId === null ? "未割当" : ticket.assigneeName ?? "氏名未取得"}</p>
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
