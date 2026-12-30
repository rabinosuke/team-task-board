import { useLayoutEffect, useRef } from "react";
import { permissionLabels } from "../settings/settings-model";
import type { MemberReview } from "./member-review";

type Props = {
  review: MemberReview;
  removing: boolean;
  busy: boolean;
  cancel: () => void;
  submit: () => void;
};

export default function MemberConfirmation({ review, removing, busy, cancel, submit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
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
        {review.title}
      </h2>
      <div id="member-impact" className="mt-3 space-y-3 text-sm leading-6">
        {review.transition && (
          <p className="font-semibold text-sky-800 dark:text-sky-200">{review.transition.from} → {review.transition.to}</p>
        )}
        <p>{review.impact}</p>
        {review.transition && (
          <div className="rounded-lg bg-slate-100 p-3 dark:bg-slate-800">
            <p className="font-semibold">維持する個別権限</p>
            <p>{review.transition.retained.map(code => permissionLabels[code]).join("、") || "なし"}</p>
            <p className="mt-1 text-xs leading-5">一般メンバーの間はチーム全体のルールに従って適用されます。担当チケットは変わりません。</p>
          </div>
        )}
      </div>
      {/* 一覧が縦並びのときは右、2列のときは左に確定を置き、開始ボタンと離す。 */}
      <div className="mt-6 flex justify-between gap-3 md:flex-row-reverse">
        <button type="button" className="max-w-1/2 rounded-lg border px-2 py-2 text-sm sm:px-4 disabled:opacity-50"
          disabled={busy} onClick={cancel}>キャンセル</button>
        <button type="button" disabled={busy} onClick={submit}
          className={"max-w-1/2 rounded-lg px-2 py-2 text-sm sm:px-4 font-semibold text-white disabled:opacity-50 " +
            (removing ? "bg-red-700 hover:bg-red-800" : "bg-sky-700 hover:bg-sky-800")}>
          {busy ? "保存中…" : review.submitLabel}
        </button>
      </div>
    </dialog>
  );
}
