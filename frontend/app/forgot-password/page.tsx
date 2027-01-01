"use client";

import { useRef, useState, type SubmitEvent } from "react";
import {
  loginCodeLimit, loginCodeTooLong, resendMinutes, resetMinutes, resetReceipt, validLoginCode, type PasswordResetRequest,
} from "@team-task-board/contracts/password";
import { requestReset } from "@/app/password-api";
import { PasswordPanel, PasswordSubmissionDenied } from "@/app/password-panel";
import { usePasswordForm } from "@/app/use-password-form";

const labels = { companyId: "会社ID", employeeId: "社員ID" };

function codeError(label: string, value: FormDataEntryValue | null) {
  return typeof value === "string" && loginCodeTooLong(value)
    ? `${label}は${loginCodeLimit}文字以内で入力してください。`
    : `${label}を1行で入力してください。`;
}

export default function ForgotPasswordPage() {
  const previous = useRef<(PasswordResetRequest & { operationId: string }) | null>(null);
  const [receipt, setReceipt] = useState("");
  const { form, feedback, state, error, busy, show, edit, review, send } =
    usePasswordForm<Awaited<ReturnType<typeof requestReset>>>();

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state !== "editing") return;
    const data = new FormData(event.currentTarget);
    const companyId = data.get("companyId"), employeeId = data.get("employeeId");
    if (!validLoginCode(companyId)) return show("companyId", codeError(labels.companyId, companyId));
    if (!validLoginCode(employeeId)) return show("employeeId", codeError(labels.employeeId, employeeId));
    await send(async signal => {
      const last = previous.current;
      const operationId = last?.companyId === companyId && last.employeeId === employeeId
        ? last.operationId : crypto.randomUUID();
      previous.current = { companyId, employeeId, operationId };
      const result = await requestReset({ companyId, employeeId }, operationId, signal);
      if (!signal.aborted) {
        setReceipt(resetReceipt(operationId));
        if (result === "accepted") previous.current = null;
      }
      return result;
    });
  }

  const receiptInfo = (
    <div className="space-y-1 text-sm leading-6">
      <p className="font-semibold">受付番号　{receipt}</p>
      <p>同じ宛先に複数のメールが届いた場合は、受付番号が一致するメールをお使いください。</p>
    </div>
  );

  return (
    <PasswordPanel title="パスワード再設定の申込み">
      {state === "forbidden" ? (
        <PasswordSubmissionDenied request feedback={feedback} />
      ) : state === "accepted" ? (
        <div className="space-y-4 text-sm leading-6">
          <p role="status" ref={feedback} tabIndex={-1}
            className="rounded-lg bg-sky-50 p-4 text-sky-950 dark:bg-sky-950 dark:text-sky-100">
            該当するアカウントがある場合、登録済みのメールアドレスに再設定メールを送信します
          </p>
          {receiptInfo}
          <p>リンクは発行から{resetMinutes}分以内に1回だけ使えます。届かない場合は迷惑メールフォルダもご確認ください。</p>
          <p>前回の発行から{resendMinutes}分未満は新しいメールが届きません。前回の受付番号をご確認ください。再発行後は最新のリンクをお使いください。</p>
          <a className="inline-block underline" href="/forgot-password">もう一度申し込む</a>
        </div>
      ) : (
        <form ref={form} method="post" onSubmit={submit}>
          <fieldset disabled={busy || state === "uncertain"} className="min-w-0 space-y-5">
            <p className="text-sm leading-6 text-slate-600 dark:text-slate-300">
              ログインに使う会社IDと社員IDを入力してください。登録済みのメールアドレスに再設定用のリンクをお送りします。
            </p>
            {(["companyId", "employeeId"] as const).map(name => (
              <div key={name}>
                <label htmlFor={name} className="text-sm font-semibold">{labels[name]}</label>
                <input type="text" id={name} name={name} required autoCapitalize="none" spellCheck={false}
                  autoComplete={name === "employeeId" ? "username" : "off"}
                  aria-invalid={error?.name === name} aria-describedby={error?.name === name ? "code-error" : undefined}
                  onChange={() => edit(name)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 outline-sky-600 dark:border-slate-600" />
                {error?.name === name && <p role="alert" id="code-error" className="mt-1 text-sm text-red-700 dark:text-red-300">{error.message}</p>}
              </div>
            ))}
            <button type="submit" disabled={state !== "editing"}
              className="w-full cursor-pointer rounded-lg bg-sky-700 p-3 font-semibold text-white hover:bg-sky-800 disabled:opacity-60">
              {busy ? "送信中…" : "再設定メールを送る"}
            </button>
          </fieldset>
          {state === "rejected" && <p ref={feedback} tabIndex={-1} role="alert" className="mt-5 text-red-700 dark:text-red-300">
            会社IDと社員IDを確認してください。修正すると再度申し込めます。
          </p>}
          {state === "too-large" && <p ref={feedback} tabIndex={-1} role="alert" className="mt-5 text-red-700 dark:text-red-300">
            入力が大きすぎるため受け付けられませんでした。会社IDと社員IDを修正してください。
          </p>}
          {state === "uncertain" && <div className="mt-5 space-y-3">
            <p ref={feedback} tabIndex={-1} role="alert">受付結果を確認できません。受信箱をご確認ください。同じ内容で再試行すると同じ受付番号を使います。</p>
            {receiptInfo}
            <button type="button" onClick={review} className="cursor-pointer rounded-lg border px-4 py-2 text-sm font-semibold">入力を見直す</button>
          </div>}
        </form>
      )}
      <a className="mt-5 block w-fit text-sm underline" aria-disabled={busy} href={busy ? undefined : "/login"}>ログイン画面へ</a>
    </PasswordPanel>
  );
}
