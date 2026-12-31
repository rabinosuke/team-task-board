import { useLayoutEffect, useRef } from "react";
import { inviteHours, type InvitationEmployee } from "@team-task-board/contracts/invitations";
import { employeeCodeLabel, employeeNameLabel } from "../employee-label";

type Props = { row: InvitationEmployee; busy: boolean; close: () => void; send: () => void };

export default function InvitationConfirmation({ row, busy, close, send }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    // 最初のボタンへの自動スクロールで、宛先の先頭を隠さない。
    heading.current?.focus({ preventScroll: true });
    dialog.scrollTop = 0;
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="invite-title" aria-describedby="invite-details"
      onCancel={event => { event.preventDefault(); if (!busy) close(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white p-4 text-slate-900 shadow-xl backdrop:bg-slate-950/50 sm:p-6 dark:bg-slate-900 dark:text-white">
      <h2 id="invite-title" ref={heading} tabIndex={-1} className="text-lg font-bold outline-none">
        {row.expired ? "招待リンクの再発行" : "招待メールの送信"}
      </h2>
      <div id="invite-details" className="text-sm leading-6">
        <div className="my-3 rounded-xl bg-slate-50 p-3 wrap-anywhere dark:bg-slate-800">
          <p className="font-bold"><bdi>{employeeNameLabel(row.name)}</bdi></p>
          <p>社員ID　<bdi>{employeeCodeLabel(row.employeeCode)}</bdi></p>
          <p className="mt-1 font-semibold text-sky-800 dark:text-sky-300"><bdi>{row.email}</bdi></p>
        </div>
        <p>この宛先に初回パスワード設定用のリンクを送ります。リンクは{inviteHours}時間以内に1回だけ使えます。</p>
      </div>
      <div className="mt-5 flex flex-row-reverse justify-between gap-2 text-sm font-semibold">
        <button type="button" disabled={busy} onClick={close}
          className="cursor-pointer rounded-lg border border-slate-300 px-2 py-3 disabled:opacity-50 sm:px-4">キャンセル</button>
        <button type="button" disabled={busy} onClick={send}
          className="max-w-1/2 cursor-pointer rounded-lg bg-sky-700 px-3 py-3 text-white hover:bg-sky-800 disabled:opacity-50">
          {busy ? "送信中…" : row.expired ? "再発行して送る" : "招待メールを送る"}
        </button>
      </div>
    </dialog>
  );
}
