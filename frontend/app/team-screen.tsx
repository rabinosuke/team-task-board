"use client";

import { startTransition, useEffect, useLayoutEffect, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CheckingTeamAccess } from "./use-team-dialog";
import { listenForLogin } from "@/lib/login-change";

// 履歴復帰時は以前の画面を破棄する。ログイン通知だけでは社員が交代したか分からない。
type Props = { children: ReactNode };

export default function TeamScreen({ children }: Props) {
  const router = useRouter();
  const [stale, setStale] = useState(false);
  const [checkingLogin, refreshLogin] = useTransition();

  // 本人と権限の再取得中はフォームを隠して保持する。社員が変われば子の key で初期化される。
  useLayoutEffect(() => {
    function verify() {
      refreshLogin(() => router.refresh());
    }
    const unsubscribe = listenForLogin(verify);
    // 別端末での再設定や権限変更はタブ間通知が来ないため、復帰時にも確認する。
    function restore() {
      if (!document.hidden) verify();
    }
    window.addEventListener("focus", restore);
    document.addEventListener("visibilitychange", restore);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", restore);
      document.removeEventListener("visibilitychange", restore);
    };
  }, [router, refreshLogin]);

  useLayoutEffect(() => {
    const conceal = () => setStale(true);
    window.addEventListener("pagehide", conceal);
    function restore(event: PageTransitionEvent) {
      if (event.persisted) conceal();
    }
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", conceal);
      window.removeEventListener("pageshow", restore);
      conceal();
    };
  }, []);

  useEffect(() => {
    if (!stale) return;
    startTransition(() => {
      router.refresh();
      setStale(false);
    });
  }, [stale, router]);

  return (
    <>
      {(stale || checkingLogin) && <p role="status" className="p-6">最新の情報を読み込み中…</p>}
      {!stale && (
        <CheckingTeamAccess value={checkingLogin}>
          <div hidden={checkingLogin} inert={checkingLogin}>{children}</div>
        </CheckingTeamAccess>
      )}
    </>
  );
}
