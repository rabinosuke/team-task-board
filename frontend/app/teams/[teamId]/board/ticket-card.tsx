import type { BoardTicket, TicketDetail } from "@team-task-board/board-contracts/tickets";

type TicketCardProps = {
  ticket: BoardTicket;
  viewerEmployeeId: string;
  onOpen: (ticketId: string) => void;
};

// カードと詳細で同じ担当者・期限を表示する。氏名がなくてもIDで判定できる。
export function TicketInfo({ ticket, viewerEmployeeId }: {
  ticket: BoardTicket | TicketDetail;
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

export default function TicketCard({ ticket, viewerEmployeeId, onOpen }: TicketCardProps) {
  return (
    <article className="relative rounded-lg border border-slate-200 bg-white p-4 shadow-sm wrap-anywhere transition-colors hover:border-sky-400 focus-within:ring-2 focus-within:ring-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:hover:border-sky-400">
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 font-medium">
          <button
            type="button"
            aria-haspopup="dialog"
            data-ticket-id={ticket.id}
            onClick={() => onOpen(ticket.id)}
            className="cursor-pointer text-left outline-none after:absolute after:inset-0"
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
