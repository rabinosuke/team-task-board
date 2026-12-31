import { useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { normalizeEmployeeCode, validateRegistration, type RegistrationErrors, type RegistrationFields } from "@team-task-board/contracts/employees";
import { useLeaveWarning } from "@/app/use-leave-warning";
import { captureSelection, restoreSelection } from "./employee-position";
import { postEmployee } from "./employees-api";
import { directoryMessages, type AccessDenied, type DirectoryStage } from "./directory-save";

type Exit = { kind: "cancel"; refresh: boolean } | { kind: "uncertain"; employeeCode: string } | { kind: "reused" };

type Props = {
  viewer: string;
  ready: boolean;
  flightRef: RefObject<AbortController | null>;
  report: (stage: DirectoryStage | null) => void;
  denied: (reason: AccessDenied) => void;
  cancel: (exit: Exit) => void;
  complete: (fields: Pick<RegistrationFields, "name" | "employeeCode">, replayed: boolean) => void;
};

type State =
  | { stage: "editing"; errors: RegistrationErrors; needsCorrection?: true }
  | { stage: "registering" | "uncertain"; operationId: string; fields: RegistrationFields }
  | { stage: "reused" };

const inputs = [
  { key: "employeeCode", label: "社員ID", example: "例）0001", hint: "ログイン時に使います。先頭の0も残ります。途中の空白は半角スペース1個にしてください。" },
  { key: "name", label: "氏名", example: "例）山田 花子" },
  { key: "email", label: "メールアドレス", example: "例）hanako@example.com", hint: "招待とパスワード再設定に使います。" },
] as const;

export default function EmployeeRegistration({ viewer, ready, flightRef, report, denied, cancel, complete }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const focusError = useRef(false);
  const selection = useRef<ReturnType<typeof captureSelection> | null>(null);
  const warning = useRef<HTMLParagraphElement>(null);
  const [duplicateCode, setDuplicateCode] = useState<string | null>(null);
  const [rejected, setRejected] = useState<RegistrationErrors>({});
  const [draft, setDraft] = useState<RegistrationFields>({ employeeCode: "", name: "", email: "" });
  const [state, setState] = useState<State>({ stage: "editing", errors: {} });
  const busy = state.stage === "registering";
  const retry = state.stage === "uncertain";
  const isDuplicate = duplicateCode !== null && normalizeEmployeeCode(draft.employeeCode.trim()) === duplicateCode;
  const errors: RegistrationErrors = state.stage === "editing" ? { ...state.errors, ...rejected } : {};
  if (isDuplicate && !rejected.employeeCode) errors.employeeCode = directoryMessages.duplicate;
  const needsCorrection = state.stage === "editing" && state.needsCorrection === true;
  const sendBlocked = busy || isDuplicate || needsCorrection;
  const message = retry || state.stage === "reused" ? directoryMessages[state.stage]
    : needsCorrection ? directoryMessages.invalid : null;
  useLeaveWarning(!busy && Boolean(draft.employeeCode || draft.name || draft.email));

  function focusInvalidField() {
    dialog.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();
  }

  // 再確認中はモーダルを解除する。本人が変わると親のキーごと下書きが破棄される。
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node || !ready) return;
    node.showModal();
    const previous = selection.current;
    selection.current = null;
    if (previous && !focusError.current && node.contains(previous.input) &&
        !previous.input.readOnly && !previous.input.matches(":disabled")) {
      previous.input.focus();
      restoreSelection(previous);
    }
    return () => {
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && node.contains(active) && !active.readOnly && !active.matches(":disabled")) {
        selection.current = captureSelection(active);
      }
      node.close();
    };
  }, [ready]);

  // 単一行入力ではブラウザが改行を空白へ変換する。変換前に入力元の文字列を検査する。
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node || !ready || state.stage !== "editing") return;
    function check(event: Event) {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || flightRef.current) return;
      const key = inputs.find(field => field.key === input.name)?.key;
      if (!key) return;
      const text = event instanceof ClipboardEvent ? event.clipboardData?.getData("text/plain")
        : event instanceof DragEvent ? event.dataTransfer?.getData("text/plain")
        : event instanceof InputEvent ? event.data : null;
      if (!text || !/[\r\n\u2028\u2029]/u.test(text)) return;
      event.preventDefault();
      focusError.current = true;
      setRejected(previous => ({ ...previous, [key]: "改行を含めずに1行で入力し直してください。" }));
    }
    const events = ["paste", "drop", "beforeinput"];
    for (const type of events) node.addEventListener(type, check);
    return () => {
      for (const type of events) node.removeEventListener(type, check);
    };
  }, [ready, state.stage, flightRef]);

  // 低い画面でも保存結果が読める位置に移動する。再取得後も読み取り専用欄へ戻さない。
  useLayoutEffect(() => {
    if (!ready || !message || !warning.current) return;
    warning.current.focus({ preventScroll: true });
    // 案内だけを下端に合わせると直後の再送・一覧ボタンが隠れる。
    warning.current.scrollIntoView({ block: "start" });
  }, [ready, message]);

  // 重複の応答が届いた時点では入力欄がまだ無効。再表示・有効化してから対象欄へ戻す。
  useLayoutEffect(() => {
    if (!ready || !focusError.current || state.stage !== "editing") return;
    focusError.current = false;
    focusInvalidField();
  }, [ready, state, rejected]);

  function close() {
    if (!ready || flightRef.current) return;
    if (retry) cancel({ kind: "uncertain", employeeCode: state.fields.employeeCode });
    else if (state.stage === "reused") cancel({ kind: "reused" });
    else cancel({ kind: "cancel", refresh: duplicateCode !== null });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.stage === "editing") void register();
  }

  async function register() {
    if (!ready || flightRef.current || sendBlocked || state.stage === "reused") return;
    if (Object.keys(rejected).length > 0) {
      focusInvalidField();
      return;
    }
    const checked = validateRegistration(draft);
    if (!checked.ok) {
      focusError.current = true;
      setState({ stage: "editing", errors: checked.errors });
      return;
    }
    const fields = retry ? state.fields : checked.fields;
    const operationId = retry ? state.operationId : crypto.randomUUID();
    const controller = new AbortController();
    flightRef.current = controller;
    setState({ stage: "registering", fields, operationId });
    report("registering");
    const result = await postEmployee({ ...fields, expectedViewerEmployeeId: viewer }, operationId, controller.signal);
    if (controller.signal.aborted) return;
    flightRef.current = null;
    if (result === "login" || result === "forbidden") return denied(result);
    report(result);
    if (result === "registered" || result === "replayed") {
      complete({ employeeCode: fields.employeeCode, name: fields.name }, result === "replayed");
    } else if (result === "uncertain") {
      setState({ stage: result, fields, operationId });
    } else if (result === "reused") {
      setState({ stage: result });
    } else if (result === "duplicate") {
      // 入力を訂正してエラーが消えても、一覧は重複が分かる前のまま。
      setDuplicateCode(fields.employeeCode);
      focusError.current = true;
      setState({ stage: "editing", errors: {} });
    } else {
      // 400では入力が変わるまで、連打とEnterのどちらでも同じ内容を送り直さない。
      setState({ stage: "editing", errors: {}, needsCorrection: true });
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="register-title" aria-describedby="register-note"
      onCancel={event => { event.preventDefault(); close(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg rounded-2xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/50 sm:p-8 dark:bg-slate-900 dark:text-white">
      <h2 id="register-title" className="text-xl font-bold">社員登録</h2>
      <p id="register-note" className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">
        すべての項目を入力してください。未招待の社員として登録され、招待メールは送信されません。
      </p>
      <form noValidate autoComplete="off" onSubmit={submit}>
        <fieldset disabled={busy} className="mt-5 min-w-0 space-y-4">
          {inputs.map(({ key, label, example, ...options }) => (
            <div key={key}>
              <label htmlFor={"registration-" + key} className="text-sm font-semibold">{label}</label>
              <input id={"registration-" + key} name={key} required type="text"
                inputMode={key === "email" ? "email" : undefined}
                autoCapitalize="none" spellCheck={false} value={draft[key]} placeholder={example}
                readOnly={state.stage !== "editing"} aria-invalid={Boolean(errors[key])}
                aria-describedby={errors[key] || "hint" in options ? "hint-" + key : undefined}
                onChange={event => {
                  if (state.stage !== "editing" || flightRef.current) return;
                  report(null);
                  if (rejected[key]) {
                    const remaining = { ...rejected };
                    delete remaining[key];
                    setRejected(remaining);
                  }
                  setDraft({ ...draft, [key]: event.currentTarget.value });
                  setState({ stage: "editing", errors: { ...state.errors, [key]: undefined } });
                }}
                className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 px-3 text-base outline-sky-600 read-only:bg-slate-100 aria-invalid:border-red-600 dark:border-slate-600 dark:read-only:bg-slate-800" />
              {errors[key] ? <p id={"hint-" + key} role="alert" className="mt-1.5 text-sm text-red-700 dark:text-red-300">{errors[key]}</p> :
                "hint" in options && <p id={"hint-" + key} className="mt-1.5 text-xs leading-5 text-slate-500 dark:text-slate-400">{options.hint}</p>}
            </div>
          ))}
        </fieldset>
        {message && <p ref={warning} tabIndex={-1} role="alert" className="mt-4 rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-950">
          {message}{retry && " 同じ内容を再送しても二重には登録されません。"}
        </p>}
        {/* 再送時は登録ボタンの幅と余白を右端に確保し、元の位置への連打を受けない。 */}
        <div className={"mt-6 flex flex-wrap items-center gap-3 text-sm font-semibold " +
          (retry ? "pr-28" : "justify-between")}>
          <button type="button" onClick={close} disabled={busy}
            className="cursor-pointer rounded-lg border border-slate-300 px-4 py-3 hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800">
            {retry || state.stage === "reused" ? "一覧に戻る" : "キャンセル"}
          </button>
          {state.stage !== "reused" && <button type={retry ? "button" : "submit"} disabled={sendBlocked}
            onClick={retry ? event => {
              // 再送自体が即時に失敗しても、ダブルクリックの続きは受け付けない。キーボードは0。
              if (event.detail <= 1) void register();
            } : undefined}
            className={"cursor-pointer rounded-lg bg-sky-700 py-3 text-white hover:bg-sky-800 disabled:opacity-60 " +
              (retry ? "px-4" : "px-5")}>
            {busy ? "登録中…" : retry ? "同じ内容で再送" : "登録する"}
          </button>}
        </div>
      </form>
    </dialog>
  );
}
