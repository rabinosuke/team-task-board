import Link from "next/link";

// チームが存在しない場合と、所属していない場合の表示を揃える。
export default function BoardNotFound() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="mb-4 text-xl font-bold">チームが見つかりません</h1>
      <Link href="/" className="underline">チーム一覧に戻る</Link>
    </main>
  );
}
