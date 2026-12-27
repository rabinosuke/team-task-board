import type { BoardTicket, TicketDetail } from "@team-task-board/board-contracts/tickets";

type TicketCardProps = {
  ticket: BoardTicket;
  onOpen: (ticketId: string) => void;
};

// カードと詳細で担当者・期限の表示を共用する。
export function TicketInfo({ ticket }: { ticket: BoardTicket | TicketDetail }) {
  const assignee = ticket.assigneeEmployeeId === null
    ? "未割当"
    : ticket.assigneeName ?? "氏名未取得";

  return (
    <>
      <p>担当者：{assignee}</p>
      <p className="tabular-nums">{ticket.dueDate ? `期限：${ticket.dueDate}` : "期限なし"}</p>
    </>
  );
}

export default function TicketCard({ ticket, onOpen }: TicketCardProps) {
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
        <TicketInfo ticket={ticket} />
      </div>
    </article>
  );
}
