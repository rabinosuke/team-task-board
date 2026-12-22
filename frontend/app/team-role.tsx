import type { TeamRole } from "@team-task-board/board-contracts/teams";

// 画面ではAPIが判定した役割を日本語で表示する。
const labels: Record<TeamRole, string> = { leader: "リーダー", member: "メンバー" };

export function TeamRoleBadge({ role }: { role: TeamRole }) {
  return (
    <span className="rounded-full bg-sky-50 px-3 py-1 text-xs font-medium text-sky-900 dark:bg-sky-950 dark:text-sky-200">
      {labels[role]}
    </span>
  );
}
