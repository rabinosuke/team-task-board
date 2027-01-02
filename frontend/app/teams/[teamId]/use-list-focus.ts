import { useContext, useLayoutEffect, useRef } from "react";
import { CheckingTeamAccess } from "@/app/use-team-dialog";

// 閉じた時点では元の行が残っていても、保存後の一覧で移動・消失することがある。
export function useListFocus(rows: readonly unknown[]) {
  const checking = useContext(CheckingTeamAccess);
  const target = useRef<{ element: HTMLElement; resolve: () => HTMLElement | null } | null>(null);
  useLayoutEffect(() => {
    if (checking) return;
    const previous = target.current;
    target.current = null;
    if (!previous || document.activeElement !== document.body) return;
    if (!previous.element.isConnected || previous.element.matches(":disabled")) previous.resolve()?.focus();
  }, [rows, checking]);

  useLayoutEffect(() => () => { target.current = null; }, []);
  return (resolve: () => HTMLElement | null) => {
    const element = resolve();
    element?.focus();
    target.current = element ? { element, resolve } : null;
  };
}
