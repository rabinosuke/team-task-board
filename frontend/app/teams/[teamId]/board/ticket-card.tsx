"use client";

import { useRef } from "react";
import type { BoardTicket } from "@team-task-board/board-contracts/tickets";

export default function TicketCard({ ticket }: { ticket: BoardTicket }) {
  // このカードの詳細パネルを操作する。
  const panelRef = useRef<HTMLDialogElement>(null);

  // 担当者の表示内容を決める。
  const assignee = ticket.assigneeEmployeeId === null
    ? "未割当"
    : ticket.assigneeName ?? "氏名未取得";

  // 期限の表示内容を決める。
  const dueDate = ticket.dueDate ? `期限：${ticket.dueDate}` : "期限なし";

  return (
    <>
      {/* ボードに表示するチケットカード */}
      <article className="relative rounded-lg bg-white p-4 shadow-sm wrap-anywhere dark:bg-slate-800">
        <div className="flex items-start justify-between gap-2">
          <h3 className="min-w-0 font-medium">

            {/* カード全体をクリックできるようにする。 */}
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => panelRef.current?.showModal()}
              className="cursor-pointer text-left after:absolute after:inset-0"
            >
              {ticket.title}
            </button>
          </h3>

          {/* 添付資料がある場合だけ表示する。 */}
          {ticket.hasAttachments && (
            <span role="img" aria-label="添付資料あり" className="shrink-0">
              📎
            </span>
          )}
        </div>

        <div className="mt-4 space-y-1 text-sm text-slate-600 dark:text-slate-300">
          <p>担当者：{assignee}</p>
          <p>{dueDate}</p>
        </div>
      </article>

      {/* ボードを残したまま、右側に詳細パネルを開く。 */}
      <dialog
        ref={panelRef}
        aria-label="チケット詳細"
        className="m-0 ml-auto h-dvh max-h-none w-full max-w-md p-6 wrap-anywhere backdrop:bg-black/40"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-xl font-bold">{ticket.title}</h2>

          {/* 詳細パネルを閉じる。 */}
          <button
            type="button"
            onClick={() => panelRef.current?.close()}
            className="shrink-0 rounded border px-3 py-2"
          >
            閉じる
          </button>
        </div>

        {/* チケットの基本情報 */}
        <p className="mt-6">担当者：{assignee}</p>
        <p>{dueDate}</p>
      </dialog>
    </>
  );
}