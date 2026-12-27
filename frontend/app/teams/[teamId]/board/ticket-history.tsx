import type { EditField, TicketEvent } from "@team-task-board/board-contracts/tickets";
import TicketTime from "./ticket-time";

const fieldLabels = {
  title: "タイトル", description: "説明", dueDate: "期限",
} satisfies Record<EditField, string>;

const actions = {
  status_changed: "ステータスを変更しました",
  edited: "チケットを編集しました",
  archived: "チケットをアーカイブしました",
  unarchived: "アーカイブを解除しました",
  attachment_added: "添付資料を追加しました",
  attachment_deleted: "添付資料を削除しました",
  created: "チケットを起票しました",
  approved: "起票申請を承認しました",
  claimed: "担当を引き受けました",
  assigned: "担当者を割り振りました",
  reassigned: "担当を引き継ぎました",
  unassigned: "未割当に戻しました",
} satisfies Record<TicketEvent["eventType"], string>;

// 通常の詳細APIが返した変更履歴だけを、操作日時の古い順に表示する。
export default function TicketHistory({ events, statusLabels }: {
  events: TicketEvent[];
  statusLabels: Record<string, string>;
}) {
  return (
    <section aria-label="変更履歴" className="border-t border-slate-200 pt-5 dark:border-slate-700">
      <h3 className="flex items-center gap-2 font-semibold">
        変更履歴
        <span className="text-sm font-normal tabular-nums text-slate-500 dark:text-slate-400">
          {events.length}件
        </span>
      </h3>
      {events.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">変更履歴はありません。</p>
      ) : (
        <ol className="mt-4 space-y-4">
          {events.map((event, index) => (
            <li key={index} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className={`grid size-8 shrink-0 place-items-center rounded-full ${event.eventType === "approved"
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                  : "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300"}`}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d={event.eventType === "approved" ? "m5 12 4 4L19 6"
                    : event.eventType === "archived" ? "M3 4h18v5H3zM5 9v11h14V9M10 13h4"
                    : event.eventType === "unarchived" ? "M9 4 4 9l5 5M4 9h10a6 6 0 0 1 0 12h-2"
                    : event.eventType === "edited" ? "M4 16 16 4l4 4L8 20H4v-4ZM14 6l4 4"
                    : event.eventType === "attachment_deleted" ? "M5 12h14"
                    : event.eventType === "created" || event.eventType === "attachment_added" ? "M12 5v14M5 12h14" : "M4 12h16m-6-6 6 6-6 6"} />
                </svg>
              </span>
              <div className="min-w-0 wrap-anywhere">
                <p className="text-sm leading-6">
                  <span className="font-semibold">{event.actorName ?? "氏名未取得"}</span>
                  が{actions[event.eventType]}
                </p>
                {event.eventType === "status_changed" && (
                  <p className="my-1 text-sm text-slate-700 dark:text-slate-200">
                    {statusLabels[event.beforeWorkStatus]} → {statusLabels[event.afterWorkStatus]}
                  </p>
                )}
                {event.eventType === "edited" && (
                  <p className="my-1 text-sm text-slate-700 dark:text-slate-200">
                    変更項目　{event.fields.map((field) => fieldLabels[field]).join("・")}
                  </p>
                )}
                {"beforeAssigneeName" in event && (
                  <p className="my-1 text-sm text-slate-700 dark:text-slate-200">
                    {event.beforeAssigneeName ?? "未割当"} → {event.afterAssigneeName ?? "未割当"}
                  </p>
                )}
                <p className="mt-0.5 text-xs tabular-nums text-slate-600 dark:text-slate-300">
                  <TicketTime value={event.occurredAt} />
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
