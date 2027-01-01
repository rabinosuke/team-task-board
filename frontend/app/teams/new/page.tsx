"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import TeamListScreen from "../team-list-screen";
import type { MouseEvent } from "react";
import { useTeamCreation } from "./use-team-creation";
import TeamForm from "./team-form";

// ボタンの描画が変わった後の連続クリックも止める。キーボード操作や入力欄の文字選択は対象外。
function preventRepeatedClick(event: MouseEvent<HTMLElement>) {
  if (event.detail <= 1 || !(event.target instanceof Element) || !event.target.closest("button, a")) return;
  event.preventDefault();
  event.stopPropagation();
}

export default function CreateTeamPage() {
  // 結果確認ではフォームとその通知購読を終了してから、通常と同じ一覧を開く。
  return usePathname() === "/" ? <TeamListScreen reviewing /> : <CreateTeam />;
}

function CreateTeam() {
  const { viewer, access, submission, destination, canReview, checkingLogin, actionsBlocked, edit, cancel, save, retry } = useTeamCreation();
  const ready = access === "ready";
  return (
    <main onClickCapture={preventRepeatedClick} className="min-h-screen bg-slate-50 px-4 py-7 text-slate-900 sm:py-14 dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto max-w-xl">
        {destination ? (
          <p role="status">移動中です。{destination !== "review" &&
            <a className="underline" href={destination}>移動先を開く</a>}</p>
        ) : (
          <>
            <div className="mb-6 flex items-center gap-3">
              <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200">
                <svg aria-hidden="true" className="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 5v14M12 12h6m-3-3v6" />
                </svg>
              </div>
              <h1 className="text-2xl font-bold">チームを作成</h1>
            </div>
            {access === "checking" && <p role="status">チーム情報を確認中…</p>}
            {access === "waiting" && <p role="status">作成中…</p>}
            {access === "review" && (
              <div className="space-y-4">
                <p role="alert">作成結果は未確認です。{submission.status === "reviewOnly"
                  ? "再送は受け付けられませんでした。"
                  : "作成権限がないため再送できません。"}チーム一覧をご確認ください。</p>
                <button type="button" disabled={actionsBlocked} className="underline disabled:opacity-50" onClick={cancel}>チーム一覧で確認</button>
              </div>
            )}
            {access === "failed" && (
              <div className="space-y-4">
                <p role="alert">{checkingLogin ? "チーム情報を確認できませんでした。"
                  : submission.status === "saved" ? "チームは作成済みです。所属を確認できませんでした。"
                  : submission.status === "saving" ? "作成処理中です。チーム情報を確認できませんでした。"
                  : canReview ? "作成結果とチーム情報を確認できませんでした。"
                  : "チーム情報を確認できませんでした。"}</p>
                <button type="button" disabled={actionsBlocked} className="mr-5 rounded-lg border px-4 py-2 disabled:opacity-50" onClick={retry}>再試行</button>
                {submission.status !== "saving" && (
                  <button type="button" disabled={actionsBlocked} className="underline disabled:opacity-50" onClick={cancel}>
                    {canReview ? "チーム一覧で確認" : "チーム一覧に戻る"}
                  </button>
                )}
              </div>
            )}
            {(access === "forbidden" || access === "unavailable") && (
              <div className="space-y-4">
                <p role="alert">{access === "forbidden" ? "チームを作成できません。ログイン中の社員と作成権限を確認してください。"
                  : "チームは作成済みですが、現在の所属を確認できません。チーム一覧をご確認ください。"}</p>
                <Link className="inline-block underline" href="/">チーム一覧に戻る</Link>
              </div>
            )}
            {viewer && <div hidden={!ready} inert={!ready}>
              <TeamForm key={viewer} viewer={viewer} ready={ready} submission={submission}
                edit={edit} cancel={cancel} save={save} actionsBlocked={actionsBlocked} />
            </div>}
          </>
        )}
      </div>
    </main>
  );
}
