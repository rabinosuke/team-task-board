
type TextControl = HTMLInputElement | HTMLTextAreaElement;

// 日付・ファイル・メールアドレスなど選択範囲を扱えない欄はフォーカスだけ戻す。
export function captureSelection(input: TextControl) {
  return { input, from: input.selectionStart, to: input.selectionEnd, direction: input.selectionDirection ?? "none" };
}

export function restoreSelection({ input, from, to, direction }: ReturnType<typeof captureSelection>) {
  if (from === null || to === null || input.selectionStart === null) return;
  input.setSelectionRange(from, to, direction);
}
