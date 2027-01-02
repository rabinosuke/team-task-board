"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import type { TeamSettings } from "@team-task-board/board-contracts/settings";
import { previousActionEnded, useTeamAccess } from "../../team-access";
import { TeamName } from "@/app/teams/team-name";
import { TeamRoleBadge } from "@/app/team-role";
import { useLeaveWarning } from "@/app/use-leave-warning";
import SettingsFields from "./settings-fields";
import { requestSettings } from "./settings-api";
import { describeIssue, reapply, restorablePermissions, review } from "./settings-model";

const primary = "cursor-pointer rounded-lg bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-45";
const secondary = "cursor-pointer rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium hover:bg-slate-100 disabled:opacity-45 dark:border-slate-600 dark:hover:bg-slate-800";
type Notice = { message: string; error?: boolean };
type Recovery = "unknown" | "saved" | "conflict";

export default function SettingsForm({ data: refreshed }: { data: TeamSettings }) {
  const router = useRouter();
  const { checkpoint } = useTeamAccess();
  const [base, setBase] = useState(refreshed);
  const [draft, setDraft] = useState(refreshed);
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [denied, setDenied] = useState(false);
  const flight = useRef<AbortController | null>(null);
  const summary = useRef<HTMLDivElement>(null);
  const { team } = base;
  const { change, lines, warnings } = review(base, draft);
  const dirty = lines.length !== 0;
  const board = `/teams/${team.teamId}/board`;

  useLayoutEffect(() => () => { flight.current?.abort(); flight.current = null; }, []);
  useLeaveWarning((dirty || busy) && !denied && recovery !== "saved");

  // 変更中は比較元の版を固定する。キャンセル後は再取得済みの最新版を使い、
  // 保存より先に始まったGETの応答で版を戻さない。
  if (refreshed.version > base.version && !dirty && !busy && !recovery && !denied) {
    setBase(refreshed);
    setDraft(refreshed);
    setNotice(null);
  }

  function discard() {
    setDraft(base);
    setNotice(null);
    setRecovery(null);
  }

  // 不明な結果はGETで照合する。競合時は他の変更を保ったまま自分の差分だけを提示する。
  async function send(save: boolean) {
    if (flight.current) return;
    const sameLogin = checkpoint();
    const controller = new AbortController();
    flight.current = controller;
    setBusy(true);
    setNotice(null);
    try {
      const result = await requestSettings(team.teamId, controller.signal, save ? change : undefined);
      if (controller.signal.aborted) return;
      if (result.status === 401 || result.status === 403 || result.status === 404) {
        // 再確認中も完了後も、現在の本人と権限はTeamAdminViewの取得で判定する。
        if (!sameLogin()) {
          setNotice({ error: true, message: previousActionEnded });
          return;
        }
        setDenied(true);
        setRecovery(null);
        if (result.status === 401) router.replace("/login");
        return;
      }
      if (result.status === 400) {
        setNotice({ error: true, message: describeIssue(result.issue, change, draft) + "　" + result.message });
        return;
      }
      if (result.status === 204) {
        setRecovery("saved");
        setNotice({ message: "保存しました。最新の設定を読み込んでください。" });
        return;
      }
      if (!result.data) return;
      const latest = result.data;
      if (latest.team.viewerEmployeeId !== team.viewerEmployeeId) {
        setDenied(true);
        setRecovery(null);
        return;
      }
      setBase(latest);
      if (result.status === 409 || (!save && recovery === "unknown")) {
        const permissions = restorablePermissions(base, latest, change);
        const proposed = reapply(latest, { ...change, permissions });
        const remaining = review(latest, proposed).lines;
        const removed = permissions.length !== change.permissions.length;
        if (remaining.length) {
          setDraft(proposed);
          setRecovery("conflict");
          setNotice({ error: true, message: "最新の設定と変更案に差があります。差分を確認してください。" +
            (removed ? " 脱退・再加入・役割変更があった社員を変更案から除きました。" : "") });
          return;
        }
        setNotice(removed ? { error: true, message: "脱退・再加入・役割変更があった社員を変更案から除き、最新版を表示しました。" }
          : { message: "変更内容はすでに反映されています。" });
      } else {
        setNotice({ message: save ? "チーム設定を保存しました。" : "保存済みの設定を読み込みました。" });
      }
      setRecovery(null);
      setDraft(latest);
    } catch {
      if (controller.signal.aborted) return;
      const saved = recovery === "saved";
      setRecovery(saved ? "saved" : "unknown");
      setNotice({ error: true, message: saved ? "保存しました。設定の読み込みに失敗しました。" :
        "保存結果を確認できません。最新の設定を取得して変更案と照合してください。" });
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        flight.current = null;
        requestAnimationFrame(() => summary.current?.focus());
      }
    }
  }

  if (denied) return <main className="mx-auto max-w-xl p-8">
    <p role="alert">チーム設定を表示できなくなりました。</p>
    <Link href="/" className="mt-4 inline-block underline">チーム一覧に戻る</Link>
  </main>;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 text-slate-900 sm:px-6 sm:py-9 dark:text-slate-100">
      <a href={busy ? undefined : board} aria-disabled={busy}
        className="inline-flex items-center gap-1.5 text-sm hover:underline aria-disabled:opacity-50">
        <span aria-hidden="true">←</span> ボードに戻る
      </a>
      <header className="my-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">チーム設定</h1>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span className="font-medium wrap-anywhere"><TeamName name={team.name} /></span><TeamRoleBadge role={team.role} />
          <a href={busy ? undefined : `/teams/${team.teamId}/members`} aria-disabled={busy}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-100 aria-disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800">
            メンバー管理
          </a>
        </div>
      </header>
      <form onSubmit={event => {
        event.preventDefault();
        if (dirty && !recovery && !busy) void send(true);
      }}>
        <fieldset disabled={busy || !!recovery} className="min-w-0">
          <SettingsFields value={recovery === "conflict" ? base : draft} update={next => { setDraft(next); setNotice(null); }} />
        </fieldset>
        <div className="mt-5 scroll-mb-36 space-y-3 outline-none" ref={summary} tabIndex={-1}>
          {notice && <p role={notice.error ? "alert" : "status"}
            className={"rounded-lg p-4 text-sm " + (notice.error
              ? "bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100"
              : "bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100")}>{notice.message}</p>}
          {dirty && recovery !== "saved" && (
            <section className="rounded-xl border border-slate-200 p-5 text-sm wrap-anywhere dark:border-slate-700">
              <h2 className="mb-2 font-bold">{recovery === "conflict" ? "最新の設定からの変更案" : "変更内容"}</h2>
              <ul className="list-disc space-y-1 pl-5">{lines.map(line => <li key={line.key}>{line.text}</li>)}</ul>
              {warnings.map(line => <p key={line.key} className="mt-3 font-medium text-amber-800 dark:text-amber-300">{line.text}</p>)}
            </section>
          )}
        </div>
        <footer className="sticky bottom-0 mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white py-4 dark:border-slate-700 dark:bg-neutral-950">
          {recovery === "saved" || recovery === "unknown" ? (
            <button className={primary} type="button" disabled={busy} onClick={() => void send(false)}>最新の設定を取得</button>
          ) : recovery === "conflict" ? (
            <>
              <button className={secondary} type="button" onClick={discard}>最新版を使う</button>
              <button className={primary} type="button" onClick={() => {
                setRecovery(null);
                setNotice({ message: "変更案を復元しました。確認後に保存してください。" });
              }}>変更案を復元</button>
            </>
          ) : (
            <>
              <span className="mr-auto hidden text-sm text-slate-600 sm:inline dark:text-slate-300">
                {dirty ? "未保存の変更 " + (Object.keys(change.rules).length + change.permissions.length) + "件" : "未保存の変更はありません"}
              </span>
              <button type="button" className={secondary} disabled={!dirty || busy} onClick={discard}>キャンセル</button>
              <button type="submit" className={primary} disabled={!dirty || busy}>{busy ? "保存中…" : "変更を保存"}</button>
            </>
          )}
        </footer>
      </form>
    </main>
  );
}
