import type { RequestEvent } from "@team-task-board/board-contracts/requests";
import { EDIT_FIELDS, type EditField } from "@team-task-board/board-contracts/tickets";
import TicketTime from "../board/ticket-time";

const labels: Record<RequestEvent["eventType"], string> = {
  requested: "起票申請", returned: "差し戻し", resubmitted: "再提出",
  approved: "承認", withdrawn: "取り下げ", rejected: "却下",
};
const fields: Record<EditField, string> = { title: "タイトル", description: "説明", dueDate: "期限" };

function Changes({ before, after }: RequestEvent) {
  if (!before || !after) return <p className="mt-1">修正前後の記録はありません。</p>;
  const changed = EDIT_FIELDS.filter(field => before[field] !== after[field]);
  if (!changed.length) return <p className="mt-1">タイトル・説明・期限の変更なし</p>;
  return changed.map(field => (
    <div key={field} className="mt-2 space-y-1 rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
      <p className="font-medium">{fields[field]}</p>
      <p className="whitespace-pre-wrap text-slate-600 dark:text-slate-300">修正前　{before[field] ?? "未入力"}</p>
      <p className="whitespace-pre-wrap">修正後　{after[field] ?? "未入力"}</p>
    </div>
  ));
}

export default function RequestHistory({ events }: { events: RequestEvent[] }) {
  return (
    <section aria-label="申請履歴" className="border-t border-slate-200 pt-5 dark:border-slate-700">
      <h3 className="font-semibold">申請履歴</h3>
      <p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">申請者本人と現在の承認権限者だけが確認できます。</p>
      {!events.length && <p className="mt-3 text-sm">履歴はありません。</p>}
      <ol className="mt-4 space-y-5">
        {events.map((event, index) => (
          <li key={index} className="relative pl-5 text-sm wrap-anywhere">
            <span aria-hidden="true" className="absolute top-1.5 left-0 size-2 rounded-full bg-sky-600" />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-semibold">{labels[event.eventType]}</span>
              <span>{event.actorName ?? "氏名未取得"}</span>
              <span className="ml-auto text-xs text-slate-600 tabular-nums dark:text-slate-300"><TicketTime value={event.occurredAt} /></span>
            </div>
            {event.reason && <p className="mt-2 whitespace-pre-wrap">理由　{event.reason}</p>}
            {event.eventType === "resubmitted" && <Changes {...event} />}
          </li>
        ))}
      </ol>
    </section>
  );
}
