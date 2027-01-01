import { readCreatedTeam, type TeamCreation } from "@team-task-board/board-contracts/teams";

export type Outcome =
  | { status: "saved"; teamId: string }
  | { status: "uncertain"; input: TeamCreation }
  | { status: "invalid" | "conflict" };

export async function postTeam(input: TeamCreation, signal: AbortSignal): Promise<Outcome | { status: "expired" } | { status: "denied" }> {
  const { operationId, ...body } = input;
  try {
    const response = await fetch("/api/teams", {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": operationId },
      body: JSON.stringify(body), cache: "no-store", redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    });
    switch (response.status) {
      case 201: return { status: "saved", teamId: readCreatedTeam(await response.json(), input) };
      case 400: case 413: return { status: "invalid" };
      case 401: return { status: "expired" };
      case 403: return { status: "denied" };
      case 409: return { status: "conflict" };
    }
  } catch {
    // 保存後に応答だけを失った可能性がある。再送には元の操作をそのまま使う。
  }
  return { status: "uncertain", input };
}
