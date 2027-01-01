import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { normalizeTeamName, teamNameHint } from "@team-task-board/board-contracts/teams";
import { useLeaveWarning } from "@/app/use-leave-warning";
import { watchSingleLine } from "@/app/watch-single-line";
import { captureSelection, restoreSelection } from "@/app/text-selection";
import type { useTeamCreation } from "./use-team-creation";

type Props = Pick<ReturnType<typeof useTeamCreation>, "submission" | "actionsBlocked" | "save" | "cancel" | "edit"> &
  { ready: boolean; viewer: string };

export default function TeamForm({ viewer, ready, submission, actionsBlocked, save, cancel, edit }: Props) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const position = useRef<ReturnType<typeof captureSelection> | null>(null);
  const { status } = submission;
  const saving = status === "saving";
  const invalid = error || (status === "invalid" ? teamNameHint : "");
  const editable = status === "editing" || status === "invalid";
  useLeaveWarning(saving || (!!name && editable));

  useLayoutEffect(() => {
    const input = field.current;
    if (!ready || !input) return;
    const previous = position.current;
    position.current = null;
    if (invalid) input.focus();
    else if (status === "uncertain" || status === "conflict") {
      // 低い画面でも案内と次の操作を一緒に見せる。
      feedback.current?.focus({ preventScroll: true });
      feedback.current?.parentElement?.scrollIntoView({ block: "nearest" });
    } else if (previous && editable) {
      input.focus({ preventScroll: true });
      restoreSelection(previous);
    }
    const stop = watchSingleLine(input, () => {
      if (!editable) return;
      setError("チーム名に改行は使えません。入力内容を修正してください。");
      input.focus();
    });
    return () => {
      stop();
      if (document.activeElement === input) position.current = captureSelection(input);
    };
  }, [ready, editable, invalid, status]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || invalid || status !== "editing") return;
    const value = normalizeTeamName(name);
    if (!value) {
      setError(teamNameHint);
      field.current?.focus();
      return;
    }
    void save({ name: value, expectedViewerEmployeeId: viewer, operationId: crypto.randomUUID() });
  }

  return (
    <form noValidate onSubmit={submit} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7 dark:border-slate-800 dark:bg-slate-900">
      <label htmlFor="team-name" className="font-semibold">チーム名</label>
      <input ref={field} id="team-name" name="name" value={name} autoComplete="off" required
        readOnly={!editable} disabled={saving} aria-invalid={!!invalid} aria-describedby={invalid ? "name-error" : "name-hint"}
        onChange={event => {
          if (!ready || !editable) return;
          setName(event.target.value);
          setError("");
          edit();
        }} placeholder="例　商品開発チーム"
        className="mt-2 w-full rounded-lg border border-slate-400 px-3 py-3 outline-sky-600 read-only:opacity-75 aria-invalid:border-red-600" />
      {invalid ? <p role="alert" id="name-error" className="mt-2 text-sm text-red-700 dark:text-red-300">{invalid}</p>
        : <p id="name-hint" className="mt-2 text-sm text-slate-600 dark:text-slate-300">前後の空白を除いて100文字以内</p>}
      {submission.status === "uncertain" || status === "conflict" ? (
        <div className="mt-5 scroll-mb-5 space-y-3">
          <p role="alert" tabIndex={-1} ref={feedback} className="rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
            {status === "uncertain" ? "作成結果を確認できませんでした。同じ内容で再試行するか、チーム一覧で確認してください。"
              : "この操作はすでに受け付けられています。チーム一覧で確認してください。"}
          </p>
          <div className="flex flex-wrap justify-between gap-3 text-sm">
            {submission.status === "uncertain" && <button type="button" disabled={actionsBlocked}
              className="rounded-lg border px-3 py-3 font-semibold disabled:opacity-50"
              onClick={() => void save(submission.input)}>同じ内容で再試行</button>}
            <button type="button" disabled={actionsBlocked} onClick={cancel} className="px-1 py-3 underline disabled:opacity-50">チーム一覧で確認</button>
          </div>
        </div>
      ) : (
        <>
          <div className="my-6 rounded-xl bg-slate-50 p-4 text-sm leading-6 dark:bg-slate-800">
            <p className="font-semibold">あなたが最初のリーダーになります。</p>
            <p className="mt-1 text-slate-600 dark:text-slate-300">作成後にボードが開きます。「チーム設定」でメンバーを追加し、ルールを変更できます。</p>
            <dl className="mt-4 space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
              <div className="flex flex-wrap justify-between gap-x-2"><dt>直接起票・未割当の引き受け</dt><dd className="font-semibold">全メンバー</dd></div>
              <div className="flex flex-wrap justify-between gap-x-2"><dt>承認・編集・担当の引き継ぎ</dt><dd className="font-semibold">リーダーのみ</dd></div>
            </dl>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3 text-sm font-semibold">
            <button type="button" disabled={saving} onClick={cancel} className="cursor-pointer rounded-lg border border-slate-300 px-3 py-3 disabled:opacity-50">キャンセル</button>
            <button type="submit" disabled={!!invalid || status !== "editing"}
              className="cursor-pointer rounded-lg bg-sky-800 px-5 py-3 text-white hover:bg-sky-900 disabled:opacity-60">
              {saving ? "作成中…" : "作成する"}
            </button>
          </div>
        </>
      )}
    </form>
  );
}
