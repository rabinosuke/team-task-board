// 氏名やチーム名の異体字セレクタや結合文字は、表示可能な文字と一緒なら保持する。
export function hasVisibleText(value: string) {
  return /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{C}\p{M}\u2800]/u.test(value);
}

// HTMLの単一行入力で変換される前と、APIで受け取った直後に同じ文字を検査する。
export function hasLineBreak(text: string) {
  return /[\r\n\u2028\u2029]/u.test(text);
}
