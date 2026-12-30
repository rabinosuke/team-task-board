import { useEffect } from "react";

// 管理画面は独立した文書で開く。履歴移動・再読込・タブを閉じる場合も同じ確認を行う。
export function useLeaveWarning(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [enabled]);
}
