"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { BoardColumn, BoardResponse } from "@team-task-board/board-contracts/tickets";
import { TeamRoleBadge } from "@/app/team-role";
import TicketCard from "./ticket-card";
import TicketDetailPanel from "./ticket-detail-panel";
import TicketForm from "./ticket-form";

export default function TicketBoard({ team, columns }: BoardResponse) {
  const { ticketPermissions } = team;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    return () => setSelectedId(null);
  }, []);

  function closeDetail() {
    setSelectedId(null);
    const board = boardRef.current;
    if (!board || !selectedId) return;
    const card = board.querySelector<HTMLButtonElement>(`[data-ticket-id="${selectedId}"]`);
    card?.focus();
  }

  function renderCards(column: BoardColumn) {
    if (column.tickets.length === 0) {
      return (
        <p className="py-3 text-center text-sm text-slate-500 dark:text-slate-400">
          チケットはありません
        </p>
      );
    }
    return (
      <ul className="space-y-3">
        {column.tickets.map((ticket) => (
          <li key={ticket.id}>
            <TicketCard ticket={ticket} onOpen={setSelectedId} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div ref={boardRef}>
      <header className="mt-6 flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 text-2xl font-bold wrap-anywhere">{team.name}</h1>
        <TeamRoleBadge role={team.role} />
        {ticketPermissions.mode !== "forbidden" && (
          <div className="ml-auto">
            <TicketForm
              teamId={team.teamId}
              mode={ticketPermissions.mode}
              canAssign={ticketPermissions.canAssign}
              assigneeOptions={team.assigneeOptions}
            />
          </div>
        )}
      </header>

      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {columns.map((column) => (
          <section key={column.workStatus} aria-label={column.label}
            className="min-w-0 space-y-4 rounded-xl bg-slate-100 p-4 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">{column.label}</h2>
              <span className="text-sm tabular-nums text-slate-600 dark:text-slate-300">
                {column.tickets.length}件
              </span>
            </div>
            {renderCards(column)}
          </section>
        ))}
      </div>

      <TicketDetailPanel
        teamId={team.teamId}
        ticketId={selectedId}
        statusLabels={Object.fromEntries(columns.map((column) => [column.workStatus, column.label]))}
        onClose={closeDetail}
      />
    </div>
  );
}
