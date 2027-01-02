"use client";

import Link from "next/link";
import { preventRepeatedClick } from "@/app/prevent-repeated-action";
import { useLayoutEffect, useRef, useState } from "react";
import type { BoardColumn, BoardResponse } from "@team-task-board/board-contracts/tickets";
import { TeamName } from "@/app/teams/team-name";
import { TeamRoleBadge } from "@/app/team-role";
import { filterColumns, groupByAssignee, type AssigneeFilter } from "./board-view";
import { statusColors } from "./ticket-status";
import { useListFocus } from "../use-list-focus";
import { useTicketDrag } from "./use-ticket-drag";
import BoardSort from "./board-sort";
import TicketCard from "./ticket-card";
import TicketDetailPanel from "./ticket-detail-panel";
import TicketForm from "./ticket-form";

const filters = [
  { value: "all", label: "すべて" },
  { value: "mine", label: "自分の担当" },
  { value: "unassigned", label: "未割当" },
] as const;

const views = [
  { value: "normal", label: "通常" },
  { value: "assignee", label: "担当者別" },
] as const;

const dropStyle = "transition-colors data-[drop=allowed]:ring-2 data-[drop=allowed]:ring-sky-300 data-[drop=active]:ring-2 data-[drop=active]:ring-sky-600 data-[drop=active]:bg-sky-100 dark:data-[drop=active]:bg-sky-950";

function Choices<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-slate-600 dark:text-slate-300">{label}</span>
      <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
            className="cursor-pointer rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-200 focus-visible:outline-sky-500 aria-pressed:bg-white aria-pressed:text-sky-800 aria-pressed:shadow-sm dark:text-slate-300 dark:hover:bg-slate-800 dark:aria-pressed:bg-slate-700 dark:aria-pressed:text-sky-200"
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ColumnHeading({ column, showUnassigned }: { column: BoardColumn; showUnassigned: boolean }) {
  const unassigned = showUnassigned
    ? column.tickets.filter((ticket) => ticket.assigneeEmployeeId === null).length
    : 0;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="flex items-center gap-2 font-semibold">
        <span aria-hidden="true" className={`size-2 rounded-full ${statusColors[column.workStatus]}`} />
        {column.label}
      </h2>
      <span className="text-sm tabular-nums text-slate-600 dark:text-slate-300">
        {column.tickets.length}件
      </span>
      {unassigned > 0 && (
        <span className="ml-auto text-xs font-medium text-amber-800 dark:text-amber-300">
          うち未割当 {unassigned}件
        </span>
      )}
    </div>
  );
}

// どちらの表示でも同じカードを使い、担当者別では行ごとに3列をそろえる。
const rowGrid = "grid gap-3 md:grid-cols-[8rem_repeat(3,minmax(0,1fr))]";

export default function TicketBoard({ team, columns, sortOrder }: BoardResponse) {
  const { viewerEmployeeId, ticketPermissions } = team;
  const [filter, setFilter] = useState<AssigneeFilter>("all");
  const [filterChange, setFilterChange] = useState(0);
  const [view, setView] = useState<"normal" | "assignee">("normal");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const returnFocus = useListFocus(columns);
  const boardRef = useRef<HTMLDivElement>(null);
  const statusLabels = Object.fromEntries(columns.map((column) => [column.workStatus, column.label]));
  const drag = useTicketDrag(team.teamId, statusLabels);

  // Next.jsが前の画面を非表示で残しても、チーム一覧から開き直すときは初期表示にする。
  useLayoutEffect(() => {
    return () => {
      setFilter("all");
      setView("normal");
      setSelectedId(null);
    };
  }, []);

  // 先に絞り込めば、表示を切り替えてもカードと件数が一致する。
  const visible = filterColumns(columns, filter, viewerEmployeeId);
  const grouped = view === "assignee";
  const rows = grouped ? groupByAssignee(visible, viewerEmployeeId) : [];
  const total = visible.reduce((sum, column) => sum + column.tickets.length, 0);
  const hasTickets = columns.some((column) => column.tickets.length > 0);

  function closeDetail() {
    setSelectedId(null);
    // カードが絞り込みから外れた場合は、選択中の絞り込みにフォーカスを戻す。
    returnFocus(() => {
      const board = boardRef.current;
      if (!board || !selectedId) return null;
      return board.querySelector<HTMLButtonElement>(`[data-ticket-id="${selectedId}"]:enabled`)
        ?? board.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    });
  }

  function renderCards(column: BoardColumn) {
    if (column.tickets.length === 0) {
      return (
        <p className="py-3 text-center text-sm text-slate-500 dark:text-slate-400">
          {grouped ? "—" : "チケットはありません"}
        </p>
      );
    }
    return (
      <ul className="space-y-3">
        {column.tickets.map((ticket) => (
          <li key={ticket.id}>
            <TicketCard
              ticket={ticket}
              viewerEmployeeId={viewerEmployeeId}
              onOpen={(id) => {
                drag.dismiss();
                setSelectedId(id);
              }}
              {...drag.cardProps(ticket)}
            />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div ref={boardRef} onClickCapture={preventRepeatedClick}>
      <header className="mt-6 flex flex-wrap items-center gap-3">
        <h1 className="min-w-0 text-2xl font-bold"><TeamName name={team.name} /></h1>
        <TeamRoleBadge role={team.role} />
        <div className="ml-auto flex flex-wrap items-center gap-3">
          <Link
            href={`/teams/${team.teamId}/requests`}
            prefetch={false}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800"
          >
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 5H5v16h14V5h-3M8 3h8v4H8zM8.5 14l2.5 2.5 4.5-5" />
            </svg>
            起票申請
          </Link>
          <Link
            href={`/teams/${team.teamId}/completed`}
            prefetch={false}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800"
          >
            完了済みをすべて見る
          </Link>
          <Link
            href={`/teams/${team.teamId}/archived`}
            prefetch={false}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800"
          >
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 4h18v5H3zM5 9v11h14V9M10 13h4" />
            </svg>
            アーカイブ一覧
          </Link>
          {/* ブラウザの履歴移動にも未保存の確認が働くよう、設定だけ独立した文書で開く。 */}
          {team.role === "leader" && (
            <a
              href={`/teams/${team.teamId}/settings`}
              className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800"
            >
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M3 6h3m6 0h9M3 17h9m6 0h3" /><circle cx="9" cy="6" r="3" /><circle cx="15" cy="17" r="3" />
              </svg>
              チーム設定
            </a>
          )}
          <TicketForm
            noticeKey={selectedId + "/" + filterChange}
            setFilter={setFilter}
            teamId={team.teamId}
            mode={ticketPermissions.mode}
            canAssign={ticketPermissions.canAssign}
            assigneeOptions={team.assigneeOptions}
            viewerEmployeeId={viewerEmployeeId}
            filter={filter}
          />
        </div>
      </header>

      <div className="my-6 flex flex-wrap items-center justify-between gap-3">
        <Choices label="絞り込み" options={filters} value={filter} onChange={next => {
          if (next !== filter) setFilterChange(n => n + 1);
          setFilter(next);
        }} />
        <Choices label="表示方法" options={views} value={view} onChange={setView} />
        <BoardSort teamId={team.teamId} viewerEmployeeId={viewerEmployeeId} sortOrder={sortOrder} disabled={drag.busy} />
      </div>

      <p role="status" className={total ? "sr-only" : "mb-5 text-sm text-slate-600 dark:text-slate-300"}>
        {total > 0 ? `${total}件のチケットを表示中`
          : hasTickets ? "絞り込みに一致するチケットはありません。" : "チケットはありません。"}
      </p>

      {grouped ? (
        <div className="space-y-3">
          {/* デスクトップの列見出しと各行で同じグリッド幅を使う。 */}
          <div className={`${rowGrid} grid-cols-3 border-b border-slate-200 pb-3 dark:border-slate-700`}>
            <span className="hidden text-sm font-medium md:block">担当者</span>
            {visible.map((column) => (
              <ColumnHeading key={column.workStatus} column={column} showUnassigned={false} />
            ))}
          </div>

          {rows.map((row) => {
            const name = row.assigneeEmployeeId === null ? "未割当"
              : row.assigneeEmployeeId === viewerEmployeeId ? "自分"
              : row.assigneeName ?? "氏名未取得";
            return (
              <section key={row.assigneeEmployeeId ?? "unassigned"} aria-label={name} className={rowGrid}>
                <h2 className="pt-3 font-semibold wrap-anywhere">{name}</h2>
                {row.columns.map((column) => (
                  <section key={column.workStatus} aria-label={column.label}
                    {...drag.dropProps(column.workStatus, row.assigneeEmployeeId)}
                    className={`min-w-0 rounded-xl bg-slate-100 p-3 dark:bg-slate-900 ${dropStyle}`}>
                    <div className="mb-2 md:hidden">
                      <ColumnHeading column={column} showUnassigned={false} />
                    </div>
                    {renderCards(column)}
                  </section>
                ))}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {visible.map((column) => (
            <section key={column.workStatus} aria-label={column.label}
              {...drag.dropProps(column.workStatus)}
              className={`min-w-0 space-y-4 rounded-xl bg-slate-100 p-4 dark:bg-slate-900 ${dropStyle}`}>
              <ColumnHeading column={column} showUnassigned />
              {total > 0 && renderCards(column)}
            </section>
          ))}
        </div>
      )}

      {(drag.busy || drag.notice) && (
        <div className="fixed inset-x-4 bottom-6 z-10 mx-auto flex w-fit max-w-[90vw] items-center gap-4 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg dark:bg-slate-700">
          <p role={drag.notice?.error ? "alert" : "status"}>
            {drag.notice?.text ?? "ステータスを保存中…"}
          </p>
          {drag.notice && (
            <button type="button" onClick={drag.dismiss} className="shrink-0 underline">閉じる</button>
          )}
        </div>
      )}

      {/* 同じ本人でも役割が変わったら、選択と起票入力を残して詳細の操作権限を取り直す。 */}
      <TicketDetailPanel
        key={`${selectedId}/${team.role}`}
        boardTicket={columns.flatMap(column => column.tickets).find(ticket => ticket.id === selectedId)}
        teamId={team.teamId}
        ticketId={selectedId}
        filter={filter}
        viewerEmployeeId={viewerEmployeeId}
        statusLabels={statusLabels}
        onClose={closeDetail}
      />
    </div>
  );
}
