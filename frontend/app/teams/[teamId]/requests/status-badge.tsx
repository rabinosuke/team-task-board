import { REQUEST_LABELS, type RequestStatus } from "@team-task-board/board-contracts/requests";

const colors: Record<RequestStatus, string> = {
  pending: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  approved: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  returned: "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200",
  withdrawn: "bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200",
  rejected: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
};

export default function StatusBadge({ status }: { status: RequestStatus }) {
  return <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${colors[status]}`}>{REQUEST_LABELS[status]}</span>;
}
