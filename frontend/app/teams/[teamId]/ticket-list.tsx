"use client";

import { useListFocus } from "./use-list-focus";
import { useLayoutEffect, useRef, useState } from "react";
import { WORK_STATUS_LABELS, type ArchivedTicketsResponse, type CompletedTicketsResponse } from "@team-task-board/board-contracts/tickets";
import { TicketInfo } from "./board/ticket-card";
import TicketDetailPanel from "./board/ticket-detail-panel";
import TicketTime from "./board/ticket-time";

type Props = (CompletedTicketsResponse | ArchivedTicketsResponse) & { source: "completed" | "archived" };

export default function TicketList({ team, tickets, source }: Props) {
  const archived = source === "archived";
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const returnFocus = useListFocus(tickets);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    return () => setSelectedId(null);
  }, []);

  function closeDetail() {
    setSelectedId(null);
    const button = opener.current;
    returnFocus(() => button?.isConnected && !button.disabled ? button : heading.current);
    opener.current = null;
  }

  return (
    <>
      <header className="mt-3 mb-6">
        <div className="flex flex-wrap items-baseline gap-3">
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold">
            {archived ? "アーカイブ一覧" : "完了済みチケット一覧"}
          </h1>
          <span role="status" className="text-sm tabular-nums">{tickets.length}件</span>
        </div>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          {archived
            ? "チームのチケットをアーカイブ日時の新しい順に表示しています。"
            : "14日以上前の完了分とアーカイブ済みも含みます。"}
        </p>
      </header>

      {tickets.length === 0 ? (
        <p className="rounded-xl bg-slate-50 p-8 text-center dark:bg-slate-900">
          {archived ? "アーカイブ済みのチケットはありません" : "完了済みのチケットはありません"}
        </p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
          {tickets.map((ticket) => (
            <li
              key={ticket.id}
              className="relative flex flex-col gap-2 p-4 wrap-anywhere first:rounded-t-xl last:rounded-b-xl hover:bg-slate-50 focus-within:ring-2 focus-within:ring-sky-600 sm:flex-row sm:items-center sm:gap-5 dark:hover:bg-slate-900"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                  <span className="font-medium tabular-nums">#{ticket.ticketNo}</span>
                  {archived ? (
                    <span className="rounded-md bg-sky-50 px-2 py-0.5 text-xs text-sky-900 dark:bg-sky-950 dark:text-sky-200">
                      {WORK_STATUS_LABELS[ticket.workStatus]}
                    </span>
                  ) : ticket.archivedAt !== null && (
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">アーカイブ済み</span>
                  )}
                </div>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  data-ticket-id={ticket.id}
                  className="mt-1 cursor-pointer text-left font-semibold outline-none after:absolute after:inset-0"
                  onClick={(event) => {
                    opener.current = event.currentTarget;
                    setSelectedId(ticket.id);
                  }}
                >
                  {ticket.title}
                </button>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600 sm:w-40 sm:flex-col sm:items-start dark:text-slate-300">
                <TicketInfo ticket={ticket} viewerEmployeeId={team.viewerEmployeeId} />
              </div>
              {"completedAt" in ticket ? (
                <p className="flex shrink-0 items-center gap-1.5 text-sm tabular-nums text-emerald-800 dark:text-emerald-300">
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" />
                  </svg>
                  <span className="text-xs font-medium">完了</span>
                  <TicketTime value={ticket.completedAt} />
                </p>
              ) : (
                <p className="flex shrink-0 gap-1 text-sm tabular-nums text-slate-600 sm:flex-col sm:items-end dark:text-slate-300">
                  <span className="text-xs font-medium">アーカイブ日時</span>
                  <TicketTime value={ticket.archivedAt} />
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      <TicketDetailPanel
        key={`${selectedId}/${team.role}`}
        source={source}
        teamId={team.teamId}
        ticketId={selectedId}
        viewerEmployeeId={team.viewerEmployeeId}
        filter="all"
        statusLabels={WORK_STATUS_LABELS}
        onClose={closeDetail}
      />
    </>
  );
}
