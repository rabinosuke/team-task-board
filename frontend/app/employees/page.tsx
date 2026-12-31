"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLeaveWarning } from "@/app/use-leave-warning";
import { directoryMessages, isSaving, type AccessDenied, type DirectoryStage } from "./directory-save";
import { listenForLogin } from "@/lib/login-change";
import { loadDirectory, type Directory } from "./employees-api";
import { capturePosition, restorePosition } from "./employee-position";
import EmployeeDirectory from "./employee-directory";

type Status = "loading" | "ready" | "failed" | "forbidden" | "login";

export default function EmployeesPage() {
  const [data, setData] = useState<Directory | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const refresh = useRef<(denied?: AccessDenied) => void>(() => {});

  const list = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const flightRef = useRef<AbortController | null>(null);
  const position = useRef<ReturnType<typeof capturePosition> | null>(null);
  const [save, setSave] = useState<{ viewer: string; stage: DirectoryStage; csvOpen: boolean } | null>(null);
  const [checkingLogin, setCheckingLogin] = useState(false);
  const busy = isSaving(save?.stage);
  useLeaveWarning(busy);
  // 保存中の警告が解除された後に移動する。移動が止められてもログインへのリンクを残す。
  useEffect(() => {
    if (status === "login") window.location.replace("/login");
  }, [status]);

  useLayoutEffect(() => {
    let current: AbortController | undefined;
    let viewer: string | undefined;
    function hide() {
      if (list.current && !list.current.hidden) position.current = capturePosition(list.current, openerRef.current);
      current?.abort();
      setStatus("loading");
    }
    function clearViewer() {
      // 子の描画が切り替わる前に更新応答を無効化する。DBの確定有無は次の取得で確認する。
      flightRef.current?.abort();
      flightRef.current = null;
      openerRef.current = null;
      viewer = undefined;
      position.current = null;
      setSave(null);
      setData(null);
    }
    async function verify() {
      hide();
      if (document.hidden) return;
      const controller = new AbortController();
      current = controller;
      const result = await loadDirectory(controller.signal, viewer, reason => {
        clearViewer();
        if (reason === "changed") {
          window.scrollTo({ top: 0, behavior: "instant" });
          return;
        }
        // 403の後でも同じ取得の401は優先する。401ならこれ以上待つ必要はない。
        if (reason === "login") controller.abort();
        setStatus(reason);
      });
      if (controller.signal.aborted || result === "denied") return;
      if (result === "failed") {
        setStatus("failed");
        return;
      }
      // 一覧が先着しても同じ社員の保存応答を待つ。社員が変われば操作を引き継がない。
      viewer = result.viewerEmployeeId;
      setCheckingLogin(false);
      // CSVは取得成功後も確認・結果画面が続く。次の取得に失敗しても閉じるまで確定結果を残す。
      setSave(previous => previous?.viewer === result.viewerEmployeeId &&
        (previous.csvOpen || isSaving(previous.stage) || previous.stage === "uncertain") ? previous : null);
      setData(result);
      setStatus("ready");
    }
    function discard() {
      hide();
      clearViewer();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void verify();
    }
    refresh.current = denied => {
      if (!denied) return void verify();
      discard();
      setStatus(denied);
    };
    const unsubscribe = listenForLogin(() => {
      // 通知には本人情報がない。再確認が済むまで遅い更新応答も含めて案内を伏せる。
      setCheckingLogin(true);
      void verify();
    });
    document.addEventListener("visibilitychange", verify);
    window.addEventListener("focus", verify);
    window.addEventListener("pagehide", discard);
    window.addEventListener("pageshow", restore);
    void verify();
    return () => {
      // Next.jsが画面を保持する場合も、戻ったときに中断済みの確認・保存を復元しない。
      discard();
      unsubscribe();
      document.removeEventListener("visibilitychange", verify);
      window.removeEventListener("focus", verify);
      window.removeEventListener("pagehide", discard);
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  const ready = status === "ready";
  useLayoutEffect(() => {
    if (!ready || !list.current || !position.current) return;
    restorePosition(list.current, position.current);
    position.current = null;
  }, [ready, data]);

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
        {status === "loading" && <p role="status">社員情報を確認中…</p>}
        {status === "login" && (
          <p role="alert">ログインの有効期限が切れました。<a className="underline" href="/login">ログイン画面へ</a></p>
        )}
        {(status === "failed" || status === "forbidden") && (
          <div className="space-y-5">
            <div role="alert" className="space-y-2">
              {save && !checkingLogin && <p className="font-semibold">{directoryMessages[save.stage]}</p>}
              <p>{status === "failed" ? "社員一覧と権限を確認できませんでした。" : "社員管理は会社管理者のみ利用できます。"}</p>
            </div>
            <button type="button" className="mr-6 cursor-pointer underline" onClick={() => refresh.current()}>再試行</button>
            <a className="underline aria-disabled:opacity-50" href={busy ? undefined : "/"} aria-disabled={busy}>チーム一覧に戻る</a>
          </div>
        )}
        {data && <div key={data.viewerEmployeeId} ref={list} hidden={!ready} inert={!ready}>
          <EmployeeDirectory data={data} ready={ready} busy={busy} openerRef={openerRef} flightRef={flightRef}
            report={(stage, csvOpen = false) => setSave(stage ? { viewer: data.viewerEmployeeId, stage, csvOpen } : null)}
            refresh={denied => refresh.current(denied)} />
        </div>}
      </div>
    </main>
  );
}
