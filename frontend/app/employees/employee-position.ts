export function captureSelection(input: HTMLInputElement) {
  return { input, from: input.selectionStart ?? 0, to: input.selectionEnd ?? 0,
    direction: input.selectionDirection ?? "none" };
}

export function restoreSelection({ input, from, to, direction }: ReturnType<typeof captureSelection>) {
  input.setSelectionRange(from, to, direction);
}

// 社員IDをキーにした同じ行が残れば、上に社員が追加・削除されても表示位置を保てる。
export function capturePosition(list: HTMLDivElement, opener: HTMLButtonElement | null) {
  const active = document.activeElement;
  const control = (active instanceof HTMLInputElement || active instanceof HTMLButtonElement) &&
    list.contains(active) && !active.closest("dialog") ? active : null;
  const selection = control instanceof HTMLInputElement && control.type === "search" ? captureSelection(control) : null;

  const middle = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
  // 確認中は画面中央もフォーカスもダイアログ内なので、開いた行を直接追跡する。
  const source = opener && list.contains(opener) ? opener.closest("li") : null;
  const row = source ?? control?.closest("li") ?? middle?.closest("li");
  const anchor = (source || window.scrollY > 0) && row && list.contains(row)
    ? { row, top: row.getBoundingClientRect().top } : null;
  return { list, control, selection, anchor, scrollY: window.scrollY };
}

export function restorePosition(list: HTMLDivElement, position: ReturnType<typeof capturePosition>) {
  // 社員交代時は一覧自体が入れ替わる。競合案内などに移動したフォーカスも奪わない。
  if (document.hidden) return;
  if (list !== position.list) {
    window.scrollTo({ top: 0, behavior: "instant" });
    return;
  }
  const { control, selection, anchor, scrollY } = position;
  const active = document.activeElement;
  // 応答が速いと非表示中にフォーカスが外れない。その場合も行の増減分を補正する。
  if (active !== document.body && active !== control && !active?.closest("dialog")) return;
  if (anchor && list.contains(anchor.row)) {
    window.scrollBy({ top: anchor.row.getBoundingClientRect().top - anchor.top, behavior: "instant" });
  } else {
    window.scrollTo({ top: scrollY, behavior: "instant" });
  }
  if (!control || !list.contains(control) || active?.closest("dialog")) return;
  if (active !== control) control.focus({ preventScroll: true });
  if (selection) restoreSelection(selection);
}
