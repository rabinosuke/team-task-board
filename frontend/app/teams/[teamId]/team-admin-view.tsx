"use client";

import { useEffect, useRef, useState, type ComponentType } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { TeamSettings } from "@team-task-board/board-contracts/settings";
import { listenForLogin } from "@/lib/login-change";
import TeamViewError from "./team-view-error";

type View<T> = T | "forbidden" | "not-found" | "restoring";
type Props<T extends TeamSettings> = {
  initial: T;
  load: (teamId: string, signal: AbortSignal) => Promise<{ status: number; data?: T }>;
  Content: ComponentType<{ data: T; refresh: () => void; apply: (next: T) => void }>;
};

// 同じ社員がタブを切り替えただけなら入力は残す。別の社員には変更案を引き継がない。
export default function TeamAdminView<T extends TeamSettings>({ initial, load, Content }: Props<T>) {
  const router = useRouter();
  const { teamId } = initial.team;
  const [view, setView] = useState<View<T>>(initial);
  const [check, setCheck] = useState<"ready" | "checking" | "failed">("ready");
  const retry = useRef<() => void>(() => {});

  useEffect(() => {
    let current: AbortController | undefined;
    function conceal() {
      current?.abort();
      setCheck("checking");
    }
    async function verify() {
      conceal();
      const controller = new AbortController();
      current = controller;
      try {
        const result = await load(teamId, controller.signal);
        if (controller.signal.aborted) return;
        if (result.status === 401) {
          setView("forbidden");
          router.replace("/login");
          return;
        }
        if (result.status === 403) setView("forbidden");
        else if (result.status === 404) setView("not-found");
        else if (result.status !== 200 || !result.data) {
          setCheck("failed");
          return;
        } else {
          const latest = result.data;
          setView(previous => typeof previous === "object" && previous.team.viewerEmployeeId === latest.team.viewerEmployeeId &&
            previous.version > latest.version ? previous : latest);
        }
        setCheck("ready");
      } catch {
        if (!controller.signal.aborted) setCheck("failed");
      }
    }
    function visibility() {
      if (document.hidden) conceal();
      else void verify();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) {
        // 履歴から取り出した文書の古い変更案は再利用しない。
        setView("restoring");
        void verify();
      }
    }
    const unsubscribe = listenForLogin(verify);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", verify);
    window.addEventListener("pageshow", restore);
    retry.current = verify;
    return () => {
      current?.abort();
      unsubscribe();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", verify);
      window.removeEventListener("pageshow", restore);
    };
  }, [teamId, router, load]);

  function apply(next: T) {
    setView(previous => typeof previous === "object" && previous.team.viewerEmployeeId === next.team.viewerEmployeeId &&
      previous.version <= next.version ? next : previous);
  }

  if (view === "not-found") return <TeamViewError reason={view} />;
  if (view === "forbidden") return (
    <main className="mx-auto max-w-xl space-y-4 p-8">
      <p role="alert">チームリーダーのみ設定できます。</p>
      <button type="button" className="mr-5 underline" onClick={() => window.location.reload()}>設定を開き直す</button>
      <Link href="/" className="underline">チーム一覧に戻る</Link>
    </main>
  );
  return (
    <>
      {check === "checking" && <p role="status" className="p-6">チーム設定の閲覧権限を確認中…</p>}
      {check === "failed" && <p role="alert" className="p-6">
        閲覧権限を確認できませんでした。
        <button type="button" className="ml-3 underline" onClick={() => retry.current()}>再試行</button>
      </p>}
      <div hidden={check !== "ready"}>
        {view !== "restoring" && <Content key={view.team.viewerEmployeeId} data={view} refresh={() => retry.current()} apply={apply} />}
      </div>
    </>
  );
}
