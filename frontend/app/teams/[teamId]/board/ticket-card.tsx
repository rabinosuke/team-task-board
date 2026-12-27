import type { BoardTicket } from "@team-task-board/board-contracts/tickets";
import type { DragEventHandler } from "react";

type TicketCardProps = {
  disabled: boolean;
  draggable: boolean;
  onDragStart: DragEventHandler;
  onDragEnd: DragEventHandler;
  ticket: BoardTicket;
  viewerEmployeeId: string;
  onOpen: (ticketId: string) => void;
};

// カード、完了済み一覧と詳細で同じ担当者・期限を表示する。氏名がなくてもIDで判定できる。
export function TicketInfo({ ticket, viewerEmployeeId }: {
  ticket: Pick<BoardTicket, "assigneeEmployeeId" | "assigneeName" | "dueDate">;
  viewerEmployeeId: string;
}) {
  const isMine = ticket.assigneeEmployeeId === viewerEmployeeId;

  return (
    <>
      <p className="flex flex-wrap items-center gap-1.5">
        <span className="sr-only">担当者：</span>
        {ticket.assigneeEmployeeId === null ? (
          <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            未割当
          </span>
        ) : (
          <>
            {isMine && (
              <span className="rounded-md bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-900 dark:bg-sky-950 dark:text-sky-200">
                自分
              </span>
            )}
            <span className="min-w-0">{ticket.assigneeName ?? "氏名未取得"}</span>
          </>
        )}
      </p>
      <p className="tabular-nums">{ticket.dueDate ? `期限：${ticket.dueDate}` : "期限なし"}</p>
    </>
  );
}

export default function TicketCard({ ticket, viewerEmployeeId, onOpen, disabled, draggable, onDragStart, onDragEnd }: TicketCardProps) {
  return (
    <article
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className="relative rounded-lg border border-slate-200 bg-white p-4 shadow-sm wrap-anywhere transition-colors hover:border-sky-400 focus-within:ring-2 focus-within:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:hover:border-sky-400">
      <div className="flex items-start justify-between gap-2">
        {draggable && (
          <svg aria-hidden="true" viewBox="0 0 12 20" width="12" height="20"
            className="mt-0.5 shrink-0 fill-current text-slate-400">
            <circle cx="3" cy="4" r="1.5" /><circle cx="9" cy="4" r="1.5" />
            <circle cx="3" cy="10" r="1.5" /><circle cx="9" cy="10" r="1.5" />
            <circle cx="3" cy="16" r="1.5" /><circle cx="9" cy="16" r="1.5" />
          </svg>
        )}
        <h3 className="min-w-0 flex-1 font-medium">
          <button
            type="button"
            aria-haspopup="dialog"
            data-ticket-id={ticket.id}
            disabled={disabled}
            onClick={() => onOpen(ticket.id)}
            className={`text-left outline-none after:absolute after:inset-0 ${draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}`}
          >
            {ticket.title}
          </button>
        </h3>

        {ticket.hasAttachments && (
          <span role="img" aria-label="添付資料あり" className="shrink-0">
            📎
          </span>
        )}
      </div>

      <div className="mt-4 space-y-2 text-sm text-slate-600 dark:text-slate-300">
        <TicketInfo ticket={ticket} viewerEmployeeId={viewerEmployeeId} />
      </div>
    </article>
  );
}
