import { hasLineBreak } from "@team-task-board/contracts/employee-registration";

// ブラウザが単一行入力の改行を変換する前に扱う。以前の入力を送信しないため、画面側で再入力を求める。
export function watchSingleLine(node: HTMLElement, reject: (input: HTMLInputElement) => void) {
  function check(event: Event) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const text = event instanceof ClipboardEvent ? event.clipboardData?.getData("text/plain")
      : event instanceof DragEvent ? event.dataTransfer?.getData("text/plain")
      : event instanceof InputEvent ? event.data : null;
    if (!text || !hasLineBreak(text)) return;
    event.preventDefault();
    reject(input);
  }
  const events = ["paste", "drop", "beforeinput"];
  for (const type of events) node.addEventListener(type, check);
  return () => {
    for (const type of events) node.removeEventListener(type, check);
  };
}
