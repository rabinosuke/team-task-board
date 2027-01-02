"use client";

import { useListFocus } from "../use-list-focus";
import { useLayoutEffect, useRef, useState, useTransition } from "react";
import { useTeamAccess } from "../../team-access";
import { type RequestsResponse } from "@team-task-board/board-contracts/requests";
import TicketTime from "../board/ticket-time";
import RequestPanel from "./request-panel";
import StatusBadge from "./status-badge";

export default function RequestList({ team, canReview, requests }: RequestsResponse) {
  const { reload } = useTeamAccess();
  const [loading, start] = useTransition();
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState(canReview ? "承認待ち" : "自分の申請");
  const returnFocus = useListFocus(requests);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const tabs = [
    { label: "自分の申請", rows: requests.filter(r => r.mine), empty: "自分の申請はありません。" },
    ...(canReview ? [
      { label: "承認待ち", rows: requests.filter(r => r.status === "pending"), empty: "承認待ちの申請はありません。" },
      { label: "申請履歴", rows: requests.filter(r => r.status !== "pending"), empty: "申請履歴はありません。" },
    ] : []),
  ];
  // 承認権限だけが変わっても自分の申請の下書きは残す。他人の申請は表示しない。
  if (!canReview && selected && !requests.some(row => row.id === selected && row.mine)) setSelected(null);
  if (!canReview && tab !== "自分の申請") setTab("自分の申請");
  const current = tabs.find(t => t.label === tab) ?? tabs[0];

  useLayoutEffect(() => () => {
    setSelected(null);
    opener.current = null;
  }, []);

  function close() {
    setSelected(null);
    const button = opener.current;
    returnFocus(() => button?.isConnected && !button.disabled ? button : heading.current);
    opener.current = null;
  }

  return (
    <>
      <div className="mt-3 mb-5 flex items-center justify-between gap-3">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold">起票申請</h1>
        <button type="button" onClick={() => start(() => reload())} disabled={loading}
          className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800">
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6" />
          </svg>
          {loading ? "更新中…" : "一覧を更新"}
        </button>
      </div>
      <div role="group" aria-label="申請の表示" className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-700">
        {tabs.map(({ label, rows }) => (
          <button key={label} type="button" aria-pressed={label === current.label} onClick={() => setTab(label)}
            className="flex cursor-pointer items-center gap-1 border-b-2 border-transparent px-1.5 py-3 text-sm font-medium text-slate-600 hover:bg-slate-50 aria-pressed:border-sky-700 aria-pressed:text-sky-800 sm:gap-2 sm:px-4 dark:text-slate-300 dark:hover:bg-slate-800 dark:aria-pressed:border-sky-400 dark:aria-pressed:text-sky-300">
            {label}
            <span className="rounded-full bg-slate-100 px-1.5 text-xs leading-5 tabular-nums dark:bg-slate-800">{rows.length}<span className="sr-only">件</span></span>
          </button>
        ))}
      </div>
      <section aria-label={current.label} className="mt-5" aria-busy={loading}>
        {!current.rows.length ? (
          <p className="rounded-xl bg-slate-50 p-8 text-center dark:bg-slate-900">{current.empty}</p>
        ) : (
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-700 dark:border-slate-700">
            {current.rows.map(row => (
              <li key={row.id} className="relative flex flex-wrap items-center gap-x-5 gap-y-2 p-4 wrap-anywhere first:rounded-t-xl last:rounded-b-xl hover:bg-slate-50 focus-within:ring-2 focus-within:ring-sky-600 dark:hover:bg-slate-900">
                <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                  <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                    <span className="tabular-nums">#{row.ticketNo}</span>
                    <StatusBadge status={row.status} />
                  </div>
                  <button type="button" aria-haspopup="dialog" onClick={event => {
                    opener.current = event.currentTarget;
                    setSelected(row.id);
                  }} className="mt-2 cursor-pointer text-left font-semibold outline-none after:absolute after:inset-0">
                    {row.title}
                  </button>
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm sm:w-40">
                  {row.mine && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-xs text-sky-800 dark:bg-sky-950 dark:text-sky-300">自分</span>}
                  {row.applicantName}
                  {!row.applicantActive && <span className="text-xs text-slate-500 dark:text-slate-400">（脱退済み）</span>}
                </div>
                <p className="ml-auto text-right text-sm text-slate-600 tabular-nums dark:text-slate-300">
                  <span className="hidden text-xs sm:block">申請日時</span>
                  <TicketTime value={row.createdAt} />
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
      {/* 承認権限が残っても割り振りの可否は役割で変わる。 */}
      {selected && <RequestPanel key={`${selected}/${team.role}`} viewerEmployeeId={team.viewerEmployeeId}
        teamId={team.teamId} id={selected} onClose={close} />}
    </>
  );
}
