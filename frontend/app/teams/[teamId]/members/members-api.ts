import type { AccessRecovery } from "../team-admin-view";
import { readTeams } from "@team-task-board/board-contracts/teams";
import { readMembers, type MembershipChange } from "@team-task-board/board-contracts/members";

export async function requestMembers(teamId: string, signal: AbortSignal, change?: MembershipChange) {
  const response = await fetch(`/api/teams/${encodeURIComponent(teamId)}/members`, {
    method: change ? "PATCH" : "GET",
    ...(change && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) }),
    cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
  const { status } = response;
  if (status === 200) return { status, data: readMembers(await response.json(), teamId) } as const;
  if (status === 400 || status === 409) {
    const body = await response.json().catch(() => null);
    return { status, message: typeof body?.message === "string" ? String(body.message) : "最新の一覧を確認してください。" } as const;
  }
  if (status === 204 || status === 401 || status === 403 || status === 404) return { status } as const;
  throw new Error("メンバー情報の通信に失敗しました。");
}

// 降格・脱退後も読める所属一覧で、送信した本人と現在の所属を照合する。
export async function recoverSelfChange(
  teamId: string, employeeId: string, action: "demote" | "remove", signal: AbortSignal,
): Promise<AccessRecovery> {
  const response = await fetch("/api/teams", {
    cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
  if (response.status === 401) return { action: "redirect", path: "/login" };
  if (response.status !== 200) throw new Error("現在の所属を確認できません。");
  const current = readTeams(await response.json());
  if (current.viewerEmployeeId.toLowerCase() !== employeeId.toLowerCase()) return null;
  const team = current.teams.find(row => row.teamId.toLowerCase() === teamId.toLowerCase());
  if (team?.role === "leader") return { action: "reload" };
  if (action === "remove") return team ? null : { action: "redirect", path: "/" };
  return team?.role === "member" ? { action: "redirect", path: `/teams/${encodeURIComponent(teamId)}/board` } : null;
}
