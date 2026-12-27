import { useEffect, useId, useRef, useState } from "react";
import { checkTicketContent, type TicketContent } from "@team-task-board/board-contracts/tickets";
import TicketContentFields from "./ticket-content-fields";

type Props = {
  ticket: TicketContent;
  initial: TicketContent;
  saving: boolean;
  error?: string;
  onCancel: () => void;
  onSave: (changes: TicketContent) => void;
};

export default function TicketEditForm({ ticket, initial, saving, error, onCancel, onSave }: Props) {
  const formId = useId();
  const ref = useRef<HTMLFormElement>(null);
  const [validation, setValidation] = useState("");

  useEffect(() => {
    const title = ref.current?.elements.namedItem("title");
    if (title instanceof HTMLInputElement) title.focus();
  }, []);

  return (
    <form
      ref={ref}
      aria-label="チケットの編集"
      noValidate
      onInput={() => setValidation("")}
      onSubmit={(event) => {
        event.preventDefault();
        if (saving) return;
        const form = event.currentTarget;
        const data = new FormData(form);
        const checked = checkTicketContent({
          title: String(data.get("title") ?? ""),
          description: String(data.get("description") ?? ""),
          dueDate: String(data.get("dueDate") ?? ""),
        }, ticket);
        if (!checked.ok) {
          setValidation(checked.message);
          const title = form.elements.namedItem("title");
          if (title instanceof HTMLInputElement && !title.value.trim()) title.focus();
          return;
        }
        if (form.reportValidity()) onSave(checked.value);
      }}
    >
      <fieldset disabled={saving} className="min-w-0 disabled:opacity-70">
        <TicketContentFields formId={formId} initial={initial} />
        {(validation || error) && (
          <p role="alert" className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {validation || error}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-slate-200 pt-5 dark:border-slate-700">
          <button type="button" onClick={onCancel} className="rounded-md border px-4 py-2">
            キャンセル
          </button>
          <button type="submit" className="rounded-md bg-sky-700 px-4 py-2 font-semibold text-white hover:bg-sky-800">
            {saving ? "保存中…" : "保存する"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
