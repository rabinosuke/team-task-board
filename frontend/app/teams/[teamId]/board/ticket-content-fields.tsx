import { useLayoutEffect, useRef, useState } from "react";
import { hasLineBreak } from "@team-task-board/contracts/employee-registration";
import { watchSingleLine } from "@/app/watch-single-line";
import type { TicketContent } from "@team-task-board/board-contracts/tickets";

const inputClass = "mt-2 block min-w-0 w-full rounded-md border border-slate-300 bg-white px-3 py-2 focus:outline-sky-600 dark:border-slate-600 dark:bg-slate-900";

// 起票時は空欄、編集時は登録済みの3項目から始める。
export default function TicketContentFields({ formId, initial, multilineTitle = false }: {
  formId: string;
  initial?: TicketContent;
  multilineTitle?: boolean;
}) {
  const title = useRef<HTMLInputElement>(null);
  const [rejected, setRejected] = useState(false);
  const legacy = !!initial && (multilineTitle || hasLineBreak(initial.title));
  useLayoutEffect(() => {
    const node = title.current;
    if (!node) return;
    const stop = watchSingleLine(node, input => {
      if (input.matches(":disabled")) return;
      input.value = "";
      input.focus();
      setRejected(true);
    });
    const clear = () => setRejected(false);
    const form = node.form;
    form?.addEventListener("reset", clear);
    return () => {
      stop();
      form?.removeEventListener("reset", clear);
    };
  }, [legacy]);

  return (
    <>
      {/* チケットのタイトル入力欄 */}
      <div className="mt-6">
        {/* ラベルと入力欄を紐付ける */}
        <label htmlFor={`${formId}-title`}>タイトル（必須）</label>

        {legacy ? (
          <>
            <textarea id={`${formId}-title`} name="title" defaultValue={initial.title} rows={2} required className={inputClass} />
            <p className="mt-1 text-sm">タイトルの変更・申請の再提出時は1行にしてください。</p>
          </>
        ) : (
          <input ref={title} id={`${formId}-title`} name="title" type="text" required
            defaultValue={initial?.title ?? ""} onInput={() => setRejected(false)} className={inputClass} />
        )}
        {rejected && <p role="alert" className="mt-1 text-sm text-red-700">タイトルは改行を含めずに入力し直してください。</p>}
      </div>

      {/* チケットの説明入力欄 */}
      <div className="mt-6">
        <label htmlFor={`${formId}-description`}>説明</label>

        <p className="mt-1 text-xs text-slate-500">タイトルと説明は合計1MBまで（UTF-8）。</p>
        {/* 複数行の文章を入力できる。初期表示は5行。 */}
        <textarea
          id={`${formId}-description`}
          name="description"
          defaultValue={initial?.description ?? ""}
          rows={5}
          className={`${inputClass} resize-y`}
        />
      </div>

      {/* チケットの期限入力欄 */}
      <div className="mt-6">
        <label htmlFor={`${formId}-due-date`}>期限</label>

        {/* カレンダーから日付を選択できる。 */}
        <input
          id={`${formId}-due-date`}
          name="dueDate"
          defaultValue={initial?.dueDate ?? ""}
          type="date"
          className={`${inputClass} dark:scheme-dark`}
        />
      </div>
    </>
  );
}
