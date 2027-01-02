import type { KeyboardEvent, MouseEvent } from "react";

// ボタンの描画が変わった後の連続クリックも止める。キーボード操作や入力欄の文字選択は対象外。
export function preventRepeatedClick(event: MouseEvent<HTMLElement>) {
  if (event.detail <= 1 || !(event.target instanceof Element) || !event.target.closest("button, a")) return;
  event.preventDefault();
  event.stopPropagation();
}

// Enterを押し続けたときだけフォーム送信とボタンの連続実行を抑える。
export function preventRepeatedEnter(event: KeyboardEvent<HTMLElement>) {
  if (!event.repeat || event.key !== "Enter" || event.nativeEvent.isComposing) return;
  if (event.target instanceof HTMLButtonElement || event.target instanceof HTMLInputElement) {
    event.preventDefault();
  }
}
