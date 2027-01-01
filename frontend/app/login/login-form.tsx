"use client";
import { useState, type SubmitEvent } from "react";
import { notifyLogin } from "@/lib/login-change";
import { sendLoginRequest } from "./login-api";
import { useRouter } from "next/navigation";
export default function LoginForm() {
  const [errorMessage, setErrorMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const router = useRouter();
  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const companyId = formData.get("companyId");
    const employeeId = formData.get("employeeId");
    const password = formData.get("password");
    if (
      typeof companyId !== "string" ||
      typeof employeeId !== "string" ||
      typeof password !== "string"
    ) {
      return;
    }

    setErrorMessage("");
    setIsSubmitting(true);
    try {
      const response = await sendLoginRequest({
        companyId,
        employeeId,
        password,
      });

      if (!response.ok) {
        if (response.status === 401) {
          setErrorMessage("会社ID・社員ID・パスワードを確認してください");
        } else {
          setErrorMessage("ログインできませんでした。もう一度お試しください。");
        }
        return;
      }

      notifyLogin();
      router.replace("/");
    } catch {
      setErrorMessage("通信に失敗しました。接続を確認して、もう一度お試しください。");
    } finally {
      setIsSubmitting(false);
    }

  }
  return (
    <form method="post" onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="companyId">会社ID</label>
        <input
          id="companyId"
          name="companyId"
          type="text"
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