"use client";
import { useLayoutEffect, useRef, useState, type SubmitEvent } from "react";
import { isLoginField } from "@team-task-board/contracts/auth";
import { watchSingleLine } from "../watch-single-line";
import { preventRepeatedClick, preventRepeatedEnter } from "../prevent-repeated-action";
import { notifyLogin } from "@/lib/login-change";
import { sendLoginRequest } from "./login-api";
import { useRouter } from "next/navigation";
export default function LoginForm() {
  const [errorMessage, setErrorMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const flight = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    const node = form.current;
    if (!node) return;
    const stop = watchSingleLine(node, input => {
      if (flight.current) return;
      input.value = "";
      input.focus();
      setErrorMessage("改行を含めずに入力し直してください。");
    });
    return () => {
      stop();
      flight.current?.abort();
      flight.current = null;
      setIsSubmitting(false);
    };
  }, []);

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (flight.current || isSubmitting) return;
    const formData = new FormData(event.currentTarget);
    const companyId = formData.get("companyId");
    const employeeId = formData.get("employeeId");
    const password = formData.get("password");
    if (!isLoginField(companyId) || !isLoginField(employeeId) || !isLoginField(password)) {
      setErrorMessage("会社ID・社員ID・パスワードを改行なしで入力してください。");
      return;
    }

    const controller = new AbortController();
    flight.current = controller;
    setErrorMessage("");
    setIsSubmitting(true);
    try {
      const response = await sendLoginRequest({
        companyId,
        employeeId,
        password,
      }, controller.signal);
      if (controller.signal.aborted) return;

      if (!response.ok) {
        if (response.status === 401) {
          setErrorMessage("会社ID・社員ID・パスワードを確認してください");
        } else {
          setErrorMessage("ログインできませんでした。もう一度お試しください。");
        }
        flight.current = null;
        setIsSubmitting(false);
        return;
      }

      notifyLogin();
      router.replace("/");
    } catch {
      if (controller.signal.aborted) return;
      flight.current = null;
      setErrorMessage("通信に失敗しました。接続を確認して、もう一度お試しください。");
      setIsSubmitting(false);
    }

  }
  return (
    <form ref={form} method="post" onSubmit={handleSubmit} onInput={() => setErrorMessage("")}
      onClickCapture={preventRepeatedClick} onKeyDownCapture={preventRepeatedEnter} className="space-y-4">
      <div>
        <label htmlFor="companyId">会社ID</label>
        <input
          id="companyId"
          name="companyId"
          type="text"
          disabled={isSubmitting}
          required
          className="block w-full rounded border px-3 py-2"
        />
      </div>

      <div>
        <label htmlFor="employeeId">社員ID</label>
        <input
          id="employeeId"
          name="employeeId"
          type="text"
          autoComplete="username"
          disabled={isSubmitting}
          required
          className="block w-full rounded border px-3 py-2"
        />
      </div>

      <div>
        <label htmlFor="password">パスワード</label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          disabled={isSubmitting}
          required
          className="block w-full rounded border px-3 py-2"
        />
      </div>

      <button type="submit" disabled={isSubmitting} className="rounded border px-4 py-2">
        {isSubmitting ? "ログイン中…" : "ログイン"}
      </button>
      <p role="alert" className="text-sm text-red-700 dark:text-red-400">
        {errorMessage}
      </p>
      <a href={isSubmitting ? undefined : "/forgot-password"} aria-disabled={isSubmitting}
        className="inline-block text-sm text-sky-700 underline underline-offset-4 dark:text-sky-300">
        パスワードを忘れた方
      </a>
    </form>
  );
}