// 後続のGETが失敗しても、PATCHで確定した結果は変えない。本人を再確認するまでは個人名を出さない。
export const grantMessages = {
  saving: "権限の変更を保存中です。",
  saved: "権限の変更は保存済みです。",
  conflict: "権限が変更済みのため、この操作は保存されませんでした。",
  rejected: "変更できませんでした。現在の社員と権限を確認してください。",
  unknown: "保存結果を確認できません。最新の一覧で権限を確認してください。",
};
export type GrantStage = keyof typeof grantMessages;

export function grantResult(status: number) {
  if (status === 204) return "saved";
  if (status === 409) return "conflict";
  if (status === 400 || status === 401 || status === 403 || status === 404) return "rejected";
  return "unknown";
}
