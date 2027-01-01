"use client";

import { useRouter } from "next/navigation";

// 一覧・ボードの取得に失敗した場合は、空の検索結果と区別する。
export function RequestError({ retry, saved = false }: { retry?: () => void; saved?: boolean }) {
  const router = useRouter();

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-xl font-bold">{saved ? "保存しました。最新の情報を取得できませんでした" : "情報を取得できませんでした"}</h1>
      {saved && <p className="mt-2">「再試行」で表示だけを更新できます。</p>}
      <p role="alert" className="mt-3">時間をおいて再度お試しください。</p>
      {/* 直後に失敗して同じ位置にボタンが戻っても、連続クリックで再送しない。 */}
      <button
        type="button"
        onClick={event => {
          if (event.detail > 1) return;
          if (retry) retry();
          else router.refresh();
        }}
        className="mt-5 rounded border px-4 py-2"
      >
        再試行
      </button>
    </main>
  );
}
