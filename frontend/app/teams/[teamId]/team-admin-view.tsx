"use client";

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { TeamSettings } from "@team-task-board/board-contracts/settings";
import { listenForLogin } from "@/lib/login-change";
import TeamViewError from "./team-view-error";
import { TeamAccessContext, useTeamChecks, type TeamAccess } from "../team-access";

type View<T> = T | "forbidden" | "not-found" | "restoring";
export type AccessRecovery = { action: "redirect"; path: string } | { action: "reload" } | null;
type Recover = (signal: AbortSignal) => Promise<AccessRecovery>;
export type AdminContentProps<T> = {
  data: T;
  refresh: () => void;
  apply: (next: T) => void;
  ready: boolean;
  setRecovery: (recover: Recover | null) => void;
};
type Props<T extends TeamSettings> = {
  initial: T;
  load: (teamId: string, signal: AbortSignal) => Promise<{ status: number; data?: T }>;
  Content: ComponentType<AdminContentProps<T>>;
};

// 同じ社員がタブを切り替えただけなら入力は残す。別の社員には変更案を引き継がない。
export default function TeamAdminView<T extends TeamSettings>({ initial, load, Content }: Props<T>) {
  const router = useRouter();
  const { teamId } = initial.team;
  const [view, setView] = useState<View<T>>(initial);
  const [check, setCheck] = useState<"ready" | "checking" | "failed">("ready");
  const retry = useRef<() => void>(() => {});
  const checks = useTeamChecks();
  const sameViewer = useEffectEvent((next: T) =>
    typeof view === "object" && view.team.viewerEmployeeId === next.team.viewerEmployeeId);
  const access = useMemo<TeamAccess>(() => ({
    checkpoint: checks.checkpoint,
    register: checks.register,
    async reload(_reason, current) {
      // 引き継ぎ一覧は詳細を閉じたときに更新する。再確認をまたいだ保存は今の詳細も取り直す。
      if (current && !current()) retry.current();
    },
  }), [checks]);
  const recoverAccess = useRef<Recover | null>(null);
  const setRecovery = useCallback((recover: Recover | null) => { recoverAccess.current = recover; }, []);
  const [destination, setDestination] = useState<string | null>(null);
  useEffect(() => {
    if (destination) window.location.replace(destination);
  }, [destination]);

  useEffect(() => {
    let current: AbortController | undefined;
    function conceal() {
      checks.invalidate();
      current?.abort();
      setCheck("checking");
    }
    async function verify() {
      conceal();
      const controller = new AbortController();
      current = controller;
      try {
        let result = await load(teamId, controller.signal);
        if (controller.signal.aborted) return;
        if ((result.status === 403 || result.status === 404) && recoverAccess.current) {
          const recovery = await recoverAccess.current(controller.signal);
          if (controller.signal.aborted) return;
          if (recovery?.action === "redirect") {
            setDestination(recovery.path);
            return;
          }
          if (recovery?.action === "reload") {
            // 所属確認までにリーダーへ戻った。再度の403・404では照合を繰り返さない。
            result = await load(teamId, controller.signal);
            if (controller.signal.aborted) return;
          }
        }
        const recheck = result.status === 200 && result.data && sameViewer(result.data);
        const detail = recheck ? await checks.recheck(controller.signal) : undefined;
        if (controller.signal.aborted) return;
        if (result.status === 401 || detail === "expired") {
          setView("forbidden");
          router.replace("/login");
          return;
        }
        if (result.status === 403 || result.status === 404) {
          setView(result.status === 403 ? "forbidden" : "not-found");
        } else if (result.status !== 200 || !result.data) {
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
      checks.invalidate();
      current?.abort();
      unsubscribe();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", verify);
      window.removeEventListener("pageshow", restore);
    };
  }, [teamId, router, load, checks]);

  // 担当チケットが増えても設定の版は変わらない。同じ版なら再取得した一覧を優先する。
  function apply(next: T) {
    setView(previous => typeof previous === "object" && previous.team.viewerEmployeeId === next.team.viewerEmployeeId &&
      previous.version < next.version ? next : previous);
  }

  if (destination) return <p role="status" className="p-6">移動中…</p>;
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
      {check === "failed" && <RetryAccess retry={() => retry.current()} />}
      <div hidden={check !== "ready"}>
        <TeamAccessContext value={access}>
          {view !== "restoring" && <Content key={view.team.viewerEmployeeId} data={view} refresh={() => retry.current()}
            ready={check === "ready"} setRecovery={setRecovery} apply={apply} />}
        </TeamAccessContext>
      </div>
    </>
  );
}

// 非表示の詳細パネルがモーダルのままでも、再試行を最前面で操作できるようにする。
function RetryAccess({ retry }: { retry: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);
  return (
    <dialog ref={dialog} aria-label="閲覧権限の確認" onCancel={event => event.preventDefault()}
      className="m-auto rounded-xl bg-white p-6 text-slate-900 backdrop:bg-black/40 dark:bg-slate-900 dark:text-white">
      <p role="alert">閲覧権限を確認できませんでした。</p>
      <button type="button" className="mt-4 underline" onClick={retry}>再試行</button>
    </dialog>
  );
}
