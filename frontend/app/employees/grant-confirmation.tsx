import { useLayoutEffect, useRef } from "react";
import { employeeCodeLabel, employeeNameLabel } from "./employee-label";
import type { EmployeeRow } from "./employees-api";

type Props = { employee: EmployeeRow; busy: boolean; cancel: () => void; confirm: () => void };

export default function GrantConfirmation({ employee, busy, cancel, confirm }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const revoke = employee.canCreateTeam;
  return (
    <dialog ref={ref} aria-labelledby="grant-title" aria-describedby="grant-impact"
      onCancel={event => { event.preventDefault(); if (!busy) cancel(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/50 sm:p-7 dark:bg-slate-900 dark:text-white">
      <h2 id="grant-title" className="text-lg font-bold">チーム作成権限の{revoke ? "解除" : "付与"}</h2>
      <div className="my-5 space-y-3 rounded-xl bg-slate-50 p-4 dark:bg-slate-800">
        <p className="wrap-anywhere font-semibold"><bdi>{employeeNameLabel(employee.name)}</bdi></p>
        <p className="text-sm wrap-anywhere">社員ID　<bdi>{employeeCodeLabel(employee.employeeCode)}</bdi></p>
        <p className="text-sm font-bold text-sky-800 dark:text-sky-300">{revoke ? "付与済み → 未付与" : "未付与 → 付与済み"}</p>
      </div>
      <p id="grant-impact" className="text-sm leading-6">
        チーム作成権限を{revoke ? "解除" : "付与"}します。現在のチームでの役割や権限は変わりません。
        <span className="mt-2 block">{revoke ? "チーム一覧から新しいチームを作成できなくなります。"
          : "チーム一覧からチームを作成でき、作成した本人が最初のリーダーになります。"}</span>
      </p>
      {/* 一覧の操作は右端。連続クリックでも確定しないように確定は左に離す。 */}
      <div className="mt-6 flex flex-row-reverse justify-between gap-2 text-sm font-semibold">
        <button type="button" disabled={busy} onClick={cancel}
          className="cursor-pointer rounded-lg border border-slate-300 px-2 py-3 sm:px-4 disabled:opacity-50">キャンセル</button>
        <button type="button" disabled={busy} onClick={confirm}
          className={"max-w-1/2 cursor-pointer rounded-lg px-3 py-3 text-white sm:px-5 disabled:opacity-50 " +
            (revoke ? "bg-red-700 hover:bg-red-800" : "bg-sky-700 hover:bg-sky-800")}>
          {busy ? "保存中…" : revoke ? "解除を確定" : "付与を確定"}
        </button>
      </div>
    </dialog>
  );
}
