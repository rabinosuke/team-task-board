"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type SubmitEvent } from "react";
import { passwordHint, validInitialPassword } from "@team-task-board/contracts/invitations";
import { watchSingleLine } from "@/app/watch-single-line";
import { useLeaveWarning } from "@/app/use-leave-warning";
import { showPasswordSetOnLogin } from "@/app/login/password-set-notice";
import { activate } from "./activation-api";

function subscribe(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

const invalidLink = "リンクが無効か、有効期限が切れています。利用開始前の方は会社管理者にご相談ください。";

export default function PasswordPage() {
  const token = useSyncExternalStore(subscribe, () => /^#invite=([\w-]{43})$/.exec(location.hash)?.[1] ?? "", () => null);
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8 dark:border-slate-700 dark:bg-slate-900">
        <h1 className="mb-5 text-2xl font-bold">初回パスワード設定</h1>
        {token === null ? <p role="status">招待リンクを確認中…</p> :
          token ? <PasswordForm key={token} token={token} /> : <p role="alert">{invalidLink}</p>}
      </div>
    </main>
  );
}

function PasswordForm({ token }: { token: string }) {
  const form = useRef<HTMLFormElement>(null);
  const flight = useRef<AbortController | null>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const reviewing = useRef(false);
  const [state, setState] = useState<"editing" | "saving" | Awaited<ReturnType<typeof activate>>>("editing");
  const [error, setError] = useState<{ name: string; message: string } | null>(null);
  const busy = state === "saving";
  useLeaveWarning(busy);

  useLayoutEffect(() => {
    const node = form.current;
    if (!node) return;
    const stop = watchSingleLine(node, input => {
      if (flight.current || input.matches(":disabled")) return;
      input.value = "";
      setError({ name: input.name, message: "改行を含めずに入力し直してください。" });
      input.focus();
    });
    return () => {
      stop();
      flight.current?.abort();
      flight.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (state === "editing" && reviewing.current) {
      reviewing.current = false;
      form.current?.querySelector<HTMLInputElement>('[name="password"]')?.focus();
    }
    feedback.current?.focus();
  }, [state]);

  useEffect(() => {
    if (state === "done") showPasswordSetOnLogin();
  }, [state]);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current || state !== "editing") return;
    const node = event.currentTarget;
    const data = new FormData(node);
    const password = data.get("password"), confirmation = data.get("confirmation");
    function show(name: string, message: string) {
      setError({ name, message });
      node.querySelector<HTMLInputElement>('[name="' + name + '"]')?.focus();
    }
    if (!validInitialPassword(password)) return show("password", passwordHint);
    if (password !== confirmation) return show("confirmation", "パスワードが一致しません。");
    const controller = new AbortController();
    flight.current = controller;
    setError(null);
    setState("saving");
    const result = await activate(token, password, confirmation, controller.signal);
    if (controller.signal.aborted) return;
    flight.current = null;
    if (result === "done" || result === "invalid") node.reset();
    setState(result);
  }

  return (
    <form ref={form} method="post" onSubmit={submit}>
      {state === "invalid" ? <p ref={feedback} tabIndex={-1} role="alert">{invalidLink}</p> : (
        <fieldset disabled={busy || state === "done" || state === "uncertain"} className="min-w-0 space-y-5">
          <p className="text-sm text-slate-600 dark:text-slate-300">{passwordHint}</p>
          {(["password", "confirmation"] as const).map(name => (
            <div key={name}>
              <label htmlFor={name} className="text-sm font-semibold">{name === "password" ? "新しいパスワード" : "確認用パスワード"}</label>
              <input type="password" id={name} name={name} required autoComplete="new-password"
                aria-invalid={error?.name === name} aria-describedby={error?.name === name ? "password-error" : undefined}
                onChange={() => {
                  if (error?.name === name) setError(null);
                  if (state === "rejected") setState("editing");
                }}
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
          onClick={() => { reviewing.current = true; setState("editing"); }}>入力を見直す</button>
      </div>}
      <a className="mt-5 inline-block text-sm underline" aria-disabled={busy} href={busy ? undefined : "/login"}>ログイン画面へ</a>
    </form>
  );
}
