import { useLayoutEffect, useRef } from "react";
import type { MembershipChange } from "@team-task-board/board-contracts/members";

export type Confirmation = { change: MembershipChange; name: string; returning: boolean };

type Props = {
  selection: Confirmation;
  busy: boolean;
  cancel: () => void;
  submit: () => void;
};

export default function MemberConfirmation({ selection, busy, cancel, submit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { name, change, returning } = selection;
  const adding = change.action === "add";
  const leaving = !adding && change.employeeId === change.expectedViewerEmployeeId;
  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby="member-confirm" aria-describedby="member-impact"
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white p-6 text-slate-900 shadow-xl backdrop:bg-black/50 dark:bg-slate-900 dark:text-slate-100"
      onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}>
      <h2 id="member-confirm" className="text-lg font-bold wrap-anywhere">
        {name}さんを{adding ? "追加" : "チームから除外"}しますか？
      </h2>
      <p id="member-impact" className="mt-3 text-sm leading-6">
        {adding ? (returning ? "一般メンバーとして再加入します。以前の役割や個別権限は復元されません。" :
          "一般メンバーとして追加します。チーム全体の操作ルールが適用されます。")
          : (leaving ? "自分を外すとこのチームを閲覧できなくなります。" : "このチームにアクセスできなくなります。") +
            "個別権限は解除され、過去のチケットと申請は残ります。"}
      </p>
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <button type="button" className="rounded-lg border px-4 py-2 text-sm disabled:opacity-50"
          disabled={busy} onClick={cancel}>キャンセル</button>
        <button type="button" disabled={busy} onClick={submit}
          className={"rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 " +
            (adding ? "bg-sky-700 hover:bg-sky-800" : "bg-red-700 hover:bg-red-800")}>
          {busy ? "保存中…" : adding ? "追加を確定" : "除外を確定"}
        </button>
      </div>
    </dialog>
  );
}
