import { useEffectEvent, useLayoutEffect } from "react";
import { listenForLogin } from "@/lib/login-change";

type Events = {
  verify: () => void;
  discard: () => void;
  restore: () => void;
  start?: () => void;
  login: () => void;
};

// 一覧・ボードと、サーバー描画のチーム画面で同じ復帰条件を使う。
// 移動中のログイン交代を見落とさないよう、最初の読み取りより先に通知を購読する。
export function useTeamEvents(events: Events) {
  const login = useEffectEvent(() => events.login());
  const verify = useEffectEvent(() => events.verify());
  const discard = useEffectEvent(() => events.discard());
  const restore = useEffectEvent(() => events.restore());
  const start = useEffectEvent(() => events.start?.());

  useLayoutEffect(() => {
    const unsubscribe = listenForLogin(login);
    function focus() {
      if (!document.hidden) verify();
    }
    function show(event: PageTransitionEvent) {
      if (event.persisted) restore();
    }
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    window.addEventListener("pagehide", discard);
    window.addEventListener("pageshow", show);
    start();
    return () => {
      unsubscribe();
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
      window.removeEventListener("pagehide", discard);
      window.removeEventListener("pageshow", show);
      discard();
    };
  }, []);
}
