import type { teams } from "../db/schema/teams";

// 承認・編集・引き継ぎの対象範囲。操作ごとの例外は呼び出し側で判定する。
export function allowsScope(leader: boolean, scope: typeof teams.$inferSelect.editScope, granted: boolean) {
  return leader || scope === "all_members" || (scope === "selected_members" && granted);
}
