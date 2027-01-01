"use client";

import { useEffect, useSyncExternalStore, type SubmitEvent } from "react";
import { passwordHint, validNewPassword, type PasswordPurpose } from "@team-task-board/contracts/password";
import { PasswordPanel, PasswordSubmissionDenied } from "@/app/password-panel";
import { setPassword } from "@/app/password-api";
import { usePasswordForm } from "@/app/use-password-form";
import { notifyLogin } from "@/lib/login-change";
import { showPasswordSetOnLogin } from "@/app/login/password-set-notice";

function subscribe(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

function InvalidLink({ reset }: { reset: boolean }) {
  return (
    <>
      リンクが無効か、有効期限が切れています。
      {reset ? <a href="/forgot-password" className="mt-3 block text-sky-700 underline dark:text-sky-300">再設定を申し込む</a>
        : "利用開始前の方は会社管理者にご相談ください。"}
    </>
  );
}

export default function PasswordPage() {
  const fragment = useSyncExternalStore(subscribe, () => location.hash, () => null);
  const reset = fragment?.startsWith("#reset=") ?? false;
  const token = fragment && /^#(?:invite|reset)=([\w-]{43})$/.exec(fragment)?.[1];
  return (
    <PasswordPanel title={fragment === null ? "パスワード設定" : reset ? "パスワード再設定" : "初回パスワード設定"}>
      {fragment === null ? <p role="status">リンクを確認中…</p> :
        token ? <PasswordForm key={fragment} token={token} purpose={reset ? "password_reset" : "invite"} /> :
          <p role="alert"><InvalidLink reset={reset} /></p>}
    </PasswordPanel>
  );
}

function PasswordForm({ purpose, token }: { purpose: PasswordPurpose; token: string }) {
  const { form, feedback, state, error, busy, show, edit, review, send } =
    usePasswordForm<Awaited<ReturnType<typeof setPassword>>>();

  useEffect(() => {
    if (state === "done") showPasswordSetOnLogin();
  }, [state]);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state !== "editing") return;
    const data = new FormData(event.currentTarget);
    const password = data.get("password"), confirmation = data.get("confirmation");
    if (!validNewPassword(password)) return show("password", passwordHint);
    if (password !== confirmation) return show("confirmation", "パスワードが一致しません。");
    await send(async signal => {
      if (purpose === "invite") return setPassword(purpose, token, password, confirmation, signal);

      // 通知は送信した操作に結び付ける。画面の切替後は usePasswordForm が表示更新だけを止める。
      // 文書自体を離れる場合は、結果を受け取れないまま終了する可能性もある。
      const leaving = () => notifyLogin();
      window.addEventListener("pagehide", leaving, { once: true });
      try {
        const result = await setPassword(purpose, token, password, confirmation, signal);
        if (result === "done" || result === "uncertain") notifyLogin();
        return result;
      } finally {
        window.removeEventListener("pagehide", leaving);
      }
    });
  }

  return (
    <form ref={form} method="post" onSubmit={submit}>
      {state === "forbidden" ? <PasswordSubmissionDenied feedback={feedback} /> :
        state === "invalid" ? <p ref={feedback} tabIndex={-1} role="alert"><InvalidLink reset={purpose === "password_reset"} /></p> : (
        <fieldset disabled={busy || state === "done" || state === "uncertain"} className="min-w-0 space-y-5">
          <p className="text-sm leading-6 text-slate-600 dark:text-slate-300">
            {passwordHint}
            {purpose === "password_reset" && "再設定すると、すべての端末でログインし直す必要があります。"}
          </p>
          {(["password", "confirmation"] as const).map(name => (
            <div key={name}>
              <label htmlFor={name} className="text-sm font-semibold">{name === "password" ? "新しいパスワード" : "確認用パスワード"}</label>
              <input type="password" id={name} name={name} required autoComplete="new-password"
                aria-invalid={error?.name === name} aria-describedby={error?.name === name ? "password-error" : undefined}
                onChange={() => edit(name)}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 outline-sky-600 dark:border-slate-600" />
              {error?.name === name && <p role="alert" id="password-error" className="mt-1 text-sm text-red-700 dark:text-red-300">{error.message}</p>}
            </div>
          ))}
          <button type="submit" disabled={state !== "editing"}
            className="w-full cursor-pointer rounded-lg bg-sky-700 p-3 font-semibold text-white hover:bg-sky-800 disabled:opacity-60">
            {busy ? "設定中…" : "設定する"}
          </button>
        </fieldset>
      )}
      {state === "rejected" && <p ref={feedback} tabIndex={-1} role="alert" className="mt-5 text-red-700 dark:text-red-300">
        入力内容を確認してください。パスワードを修正すると再度設定できます。
      </p>}
      {state === "uncertain" && <div className="mt-5 space-y-3">
        <p ref={feedback} tabIndex={-1} role="alert">設定結果を確認できません。入力したパスワードでログインをお試しください。</p>
        <button type="button" className="cursor-pointer rounded-lg border px-4 py-2 text-sm font-semibold"
          onClick={review}>入力を見直す</button>
      </div>}
      <a className="mt-5 inline-block text-sm underline" aria-disabled={busy} href={busy ? undefined : "/login"}>ログイン画面へ</a>
    </form>
  );
}
