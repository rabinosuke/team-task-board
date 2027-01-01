"use client";

import { createContext, useContext, useLayoutEffect, useRef } from "react";
import { captureSelection, restoreSelection } from "./text-selection";

export const CheckingTeamAccess = createContext(false);

function rememberPosition(panel: HTMLDialogElement) {
  const active = document.activeElement;
  const control = active instanceof HTMLElement && panel.contains(active) ? active : null;
  const selection = control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement
    ? captureSelection(control) : null;
  return { control, selection, scrollTop: panel.scrollTop };
}

// 開いている操作とネイティブのモーダル表示を分ける。
// 再確認で一時的に閉じても、同じキーのパネルに限って入力と編集位置を残す。
export function useTeamDialog(open: boolean, visible = true) {
  const checking = useContext(CheckingTeamAccess);
  const ref = useRef<HTMLDialogElement>(null);
  const position = useRef<ReturnType<typeof rememberPosition> | null>(null);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!open || !panel) {
      position.current = null;
      return;
    }
    if (checking || !visible) return;

    panel.showModal();
    const previous = position.current;
    position.current = null;
    if (previous) {
      const { control, selection, scrollTop } = previous;
      const error = panel.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)');
      if (error && error !== control) {
        error.focus();
      } else if (control && panel.contains(control) && !control.matches(":disabled")) {
        control.focus({ preventScroll: true });
        if (selection && document.activeElement === control) restoreSelection(selection);
        panel.scrollTop = scrollTop;
      }
    }

    return () => {
      position.current = rememberPosition(panel);
      panel.close();
    };
  }, [open, checking, visible]);

  return ref;
}
