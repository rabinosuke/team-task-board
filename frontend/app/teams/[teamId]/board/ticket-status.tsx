import { WORK_STATUSES, type WorkStatus } from "@team-task-board/board-contracts/tickets";

export const statusColors: Record<WorkStatus, string> = {
  todo: "bg-slate-400",
  in_progress: "bg-sky-500",
  done: "bg-emerald-500",
};

type Props = {
  current: WorkStatus;
  labels: Record<string, string>;
  saving: boolean;
  onChange: (next: WorkStatus) => void;
};

// ドラッグを使わない場合も、キーボードやタップで別の列へ移せる。
export default function TicketStatus({ current, labels, saving, onChange }: Props) {
  return (
    <fieldset disabled={saving} className="min-w-0">
      <legend className="mb-2 text-sm font-semibold">ステータス</legend>
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
        {WORK_STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            aria-pressed={status === current}
            disabled={status === current}
            onClick={() => onChange(status)}
            className="flex items-center justify-center gap-1.5 rounded-lg px-1 py-2.5 text-sm font-medium text-slate-600 enabled:cursor-pointer enabled:hover:bg-sky-100 focus-visible:outline-sky-600 aria-pressed:bg-white aria-pressed:text-sky-900 aria-pressed:shadow-sm dark:text-slate-300 dark:enabled:hover:bg-slate-700 dark:aria-pressed:bg-slate-700 dark:aria-pressed:text-white"
          >
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${statusColors[status]}`} />
            {labels[status]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
