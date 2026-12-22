"use client";

import { useRouter } from "next/navigation";

// 一覧・ボードの取得に失敗した場合は、空の検索結果と区別する。
export function RequestError() {
  const router = useRouter();

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-xl font-bold">情報を取得できませんでした</h1>
      <p role="alert" className="mt-3">時間をおいて再度お試しください。</p>
      {/* セッションと表示データをサーバー側で再取得する。 */}
      <button
        type="button"
        onClick={() => router.refresh()}
        className="mt-5 rounded border px-4 py-2"
      >
        再試行
      </button>
    </main>
  );
}
