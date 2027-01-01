import type { ReactNode, Ref } from "react";

export function PasswordSubmissionDenied({ feedback, request = false }: {
  feedback: Ref<HTMLParagraphElement>;
  request?: boolean;
}) {
  return (
    <p ref={feedback} tabIndex={-1} role="alert" className="text-sm leading-6 text-red-700 dark:text-red-300">
      このページからの送信は許可されていません。
      {request ? "正規のログイン画面から再設定の申込みを開き直してください。" : "メールに記載されたリンクから開き直してください。"}
    </p>
  );
}

export function PasswordPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8 dark:border-slate-700 dark:bg-slate-900">
        <h1 className="mb-5 text-2xl font-bold">{title}</h1>
        {children}
      </div>
    </main>
  );
}
