import type { TicketContent } from "@team-task-board/board-contracts/tickets";

const inputClass = "mt-2 block min-w-0 w-full rounded-md border border-slate-300 bg-white px-3 py-2 focus:outline-sky-600 dark:border-slate-600 dark:bg-slate-900";

// 起票時は空欄、編集時は登録済みの3項目から始める。
export default function TicketContentFields({ formId, initial }: {
  formId: string;
  initial?: TicketContent;
}) {
  return (
    <>
      {/* チケットのタイトル入力欄 */}
      <div className="mt-6">
        {/* ラベルと入力欄を紐付ける */}
        <label htmlFor={`${formId}-title`}>タイトル（必須）</label>

        {/* requiredで入力を必須にする */}
        <input
          id={`${formId}-title`}
          name="title"
          defaultValue={initial?.title ?? ""}
          type="text"
          required
          className={inputClass}
        />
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
