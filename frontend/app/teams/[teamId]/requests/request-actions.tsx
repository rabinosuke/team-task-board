import { hasLineBreak } from "@team-task-board/contracts/employee-registration";
import { attachmentLabel } from "../board/ticket-attachments";
import AssigneeOptions from "../board/assignee-options";
import { useId, useState, type FormEvent, type RefObject } from "react";
import { requestActions, type Decision, type RequestDetail } from "@team-task-board/board-contracts/requests";
import {
  ATTACHMENT_ACCEPT, ATTACHMENT_COUNT_ERROR, ATTACHMENT_LABELS, MAX_ATTACHMENTS, MAX_ATTACHMENT_MB, checkAttachments,
} from "@team-task-board/board-contracts/attachments";
import { checkTicketContent, EDIT_FIELDS } from "@team-task-board/board-contracts/tickets";
import TicketContentFields from "../board/ticket-content-fields";

type Action = Decision["action"] | "resubmit";
const primary = "cursor-pointer rounded-lg bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50";
const danger = "cursor-pointer rounded-lg bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50";
const secondary = "cursor-pointer rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800";
const names: Record<Action, string> = {
  approve: "承認する", return: "差し戻す", reject: "却下する", withdraw: "取り下げる", resubmit: "再提出する",
};

type Props = {
  formRef: RefObject<HTMLFormElement | null>;
  draft: FormData | null;
  previousAttachmentIds?: string[];
  viewerEmployeeId: string;
  detail: RequestDetail;
  saving: boolean;
  save: (input: Decision | FormData, action: Action) => Promise<void>;
};

export default function RequestActions({ formRef, draft, previousAttachmentIds, viewerEmployeeId, detail, saving, save }: Props) {
  const formId = useId();
  const [assigned, setAssigned] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [mode, setMode] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const allowed = requestActions(detail, detail.canReview);
  const { version, assigneeOptions, attachments } = detail;
  if (assigned && !assigneeOptions.some(option => option.employeeId === assigned)) setAssigned("");
  if (!Object.values(allowed).some(Boolean)) return null;
  const action = mode ?? (allowed.approve ? "approve" : allowed.resubmit ? "resubmit" : allowed.reject ? "reject" : "withdraw");
  const reasonRequired = action === "return" || action === "reject";

  // 送信後の新しいIDだけでは、今回の添付か別画面の追加かを区別できない。
  const separateFiles = draft?.has("attachments") && previousAttachmentIds &&
    attachments.some(file => !previousAttachmentIds.includes(file.id));

  function restore() {
    const form = formRef.current;
    if (!form || !draft) return;
    // 最新の版は維持する。削除対象は現在も存在する添付IDだけ復元する。
    for (const field of EDIT_FIELDS) {
      const control = form.elements.namedItem(field);
      if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
        control.value = String(draft.get(field) ?? "");
      }
    }
    if (separateFiles) {
      setError("");
      return;
    }
    const selected = new Set(draft.getAll("remove"));
    for (const input of form.querySelectorAll<HTMLInputElement>('input[name="remove"]')) {
      input.checked = selected.has(input.value);
    }
    restoreFiles();
  }

  function restoreFiles() {
    const form = formRef.current;
    if (!form || !draft) return;
    const input = form.elements.namedItem("attachments");
    if (input instanceof HTMLInputElement) {
      const selection = new DataTransfer();
      for (const file of draft.getAll("attachments")) if (file instanceof File && file.name) selection.items.add(file);
      input.files = selection.files;
    }
    setError("");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError("");
    const form = new FormData(event.currentTarget);
    if (action === "resubmit") {
      const checked = checkTicketContent({
        title: String(form.get("title")), description: String(form.get("description")), dueDate: String(form.get("dueDate")),
      });
      if (!checked.ok) return setError(checked.message);
      const files = form.getAll("attachments").filter((file): file is File => file instanceof File && file.name !== "");
      if (attachments.length - form.getAll("remove").length + files.length > MAX_ATTACHMENTS) {
        return setError(ATTACHMENT_COUNT_ERROR);
      }
      const valid = checkAttachments(files);
      if (!valid.ok) return setError(valid.message);
      if (!files.length) form.delete("attachments");
      form.set("version", version);
      void save(form, action);
    } else if (action === "approve") {
      const assignee = form.get("assignee");
      void save({ action, version, assigneeEmployeeId: assignee ? String(assignee) : null }, action);
    } else if (action === "withdraw") {
      if (mode !== "withdraw" || !confirmed) return;
      void save({ action, version }, action);
    } else {
      const reason = String(form.get("reason") ?? "").trim();
      if (!reason) return setError("理由を入力してください。");
      void save({ action, version, reason }, action);
    }
  }

  return (
    <form ref={formRef} onSubmit={submit} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <fieldset disabled={saving} className="min-w-0">
        {action === "approve" && (assigneeOptions.length ? (
          <label className="block text-sm font-medium">承認時の担当者
            <select name="assignee" value={assigned} onChange={event => setAssigned(event.target.value)} className="mt-2 w-full rounded-md border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-900">
              <AssigneeOptions options={assigneeOptions} viewerEmployeeId={viewerEmployeeId} placeholder="未割当" />
            </select>
          </label>
        ) : <p className="text-sm">承認すると未割当でボードに追加されます。</p>)}
        {reasonRequired && (
          <label className="block text-sm font-medium">{action === "return" ? "差し戻し" : "却下"}理由（必須）
            <textarea name="reason" rows={3} required className="mt-2 block w-full rounded-md border border-slate-300 p-2 dark:border-slate-600" />
          </label>
        )}
        {action === "withdraw" && (
          <p className="text-sm">承認待ちの間は申請を取り下げられます。</p>
        )}
        {mode === "withdraw" && (
          <div className="mt-4 text-sm">
            {/* 最初のボタンの位置には説明を置き、連続クリックでチェックされないようにする。 */}
            <div className="rounded-lg bg-orange-50 p-3 text-orange-950 dark:bg-orange-950 dark:text-orange-100">
              <p className="font-semibold">この申請を取り下げますか？</p>
              <p className="mt-1">取り下げると承認待ちの一覧から外れ、この申請は再提出できません。</p>
            </div>
            <label className="mt-3 flex items-center gap-2">
              <input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
              再提出できないことを確認しました
            </label>
          </div>
        )}
        {action === "resubmit" && (
          <>
            <h3 className="font-semibold">内容を修正して再提出</h3>
            {draft && (separateFiles ? (
              <div className="space-y-2 rounded-lg border p-3 text-sm">
                <p>送信した資料がすでに登録されている可能性があります。現在の添付資料を確認してください。</p>
                <button className={secondary} type="button" onClick={restore}>入力だけを復元</button>
                <button className={secondary} type="button" onClick={restoreFiles}>送信時のファイルを追加欄に戻す</button>
              </div>
            ) : <button className={secondary} type="button" onClick={restore}>入力と添付を復元</button>)}
            {/* 1行欄に旧値を代入すると改行が消えるため、復元前に欄を決める。 */}
            <TicketContentFields formId={formId} initial={detail} multilineTitle={hasLineBreak(String(draft?.get("title") ?? ""))} />
            {attachments.length > 0 && <p className="mt-4 text-sm">差し替える資料は削除にチェックし、新しい資料を選んでください。</p>}
            {attachments.map(file => (
              <label key={file.id} className="mt-2 flex items-center gap-2 text-sm wrap-anywhere">
                <input type="checkbox" name="remove" value={file.id} />{attachmentLabel(attachments, file)} を削除
              </label>
            ))}
            <label className="mt-5 block text-sm font-medium">添付資料を追加
              <input type="file" name="attachments" multiple accept={ATTACHMENT_ACCEPT}
                className="mt-2 block w-full file:mr-2 file:rounded-md file:border file:px-3 file:py-2" />
            </label>
            <p className="mt-2 text-xs leading-5 text-slate-600 dark:text-slate-300">{ATTACHMENT_LABELS} ／ 1件{MAX_ATTACHMENT_MB}MBまで ／ 合計{MAX_ATTACHMENTS}件まで</p>
          </>
        )}
        {error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {mode && <button type="button" className={secondary} onClick={() => { setMode(null); setConfirmed(false); setError(""); }}>キャンセル</button>}
          {action === "approve" && (
            <button type="button" className={secondary} onClick={() => setMode(allowed.return ? "return" : "reject")}>
              {allowed.return ? "差し戻す" : "却下する"}
            </button>
          )}
          {action === "withdraw" && !mode
            ? <button type="button" className={secondary} onClick={() => setMode("withdraw")}>取り下げる</button>
            : <button key={action} type="submit" disabled={action === "withdraw" && !confirmed} className={action === "withdraw" || action === "reject" ? danger : primary}>
                {saving ? "保存中…" : action === "withdraw" ? "取り下げを確定" : names[action]}
              </button>}
        </div>
      </fieldset>
    </form>
  );
}
