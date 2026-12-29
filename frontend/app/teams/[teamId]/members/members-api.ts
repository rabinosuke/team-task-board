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
