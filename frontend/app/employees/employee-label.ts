import { hasInvisibleCodeCharacter, hasVisibleText, normalizeEmployeeCode } from "@team-task-board/contracts/employees";

function codePointLabel(char: string) {
  return "U+" + char.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0");
}

// 旧データは書き換えず、区別できない文字と表記用の開始記号だけを明示する。
export function employeeCodeLabel(code: string) {
  const visible = hasVisibleText(code);
  const markSpaces = code.trim() !== code || code.includes("  ");
  const label = Array.from(code, char => {
    if (char === " ") return markSpaces ? "〔空白〕" : char;
    if (char === "〔" || hasInvisibleCodeCharacter(char) || /[\s\p{Cc}]/u.test(char) || !visible) {
      return "〔" + codePointLabel(char) + "〕";
    }
    return char;
  }).join("");
  // 同じ見た目の旧IDは、元のコードポイント列で見分けられるようにする。
  if (code === normalizeEmployeeCode(code)) return label;
  const points = Array.from(code, codePointLabel);
  return label + "〔" + points.join(" ") + "〕";
}

export function employeeNameLabel(name: string) {
  return hasVisibleText(name) ? name : "（氏名を表示できません）";
}
