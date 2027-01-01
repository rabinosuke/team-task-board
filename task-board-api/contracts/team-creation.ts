import { isUuid } from "@team-task-board/validation";
import { hasVisibleText } from "@team-task-board/validation/visible-text";

export type TeamCreation = { name: string; expectedViewerEmployeeId: string; operationId: string };

export const teamNameHint = "チーム名は表示できる文字を含め、100文字以内の1行で入力してください。";

// 新規作成だけの条件。保存済みの名前を読み出す際には適用しない。
export function normalizeTeamName(input: unknown): string | null {
  if (typeof input !== "string" || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(input)) return null;
  const name = input.trim();
  return name.length <= 200 && [...name].length <= 100 && hasVisibleText(name) ? name : null;
}

export function parseTeamCreation(body: unknown, operationId: unknown): TeamCreation | null {
  if (!isUuid(operationId) || !body || typeof body !== "object" || Object.keys(body).length !== 2 ||
    !("expectedViewerEmployeeId" in body) || !isUuid(body.expectedViewerEmployeeId) || !("name" in body)) return null;
  const name = normalizeTeamName(body.name);
  return name ? { name, expectedViewerEmployeeId: body.expectedViewerEmployeeId.toLowerCase(),
    operationId: operationId.toLowerCase() } : null;
}

export function readCreatedTeam(body: unknown, sent: TeamCreation) {
  if (!body || typeof body !== "object" || !("teamId" in body) || !isUuid(body.teamId) ||
    !("name" in body) || body.name !== sent.name ||
    !("viewerEmployeeId" in body) || !isUuid(body.viewerEmployeeId) ||
    body.viewerEmployeeId.toLowerCase() !== sent.expectedViewerEmployeeId.toLowerCase() ||
    !("operationId" in body) || !isUuid(body.operationId) ||
    body.operationId.toLowerCase() !== sent.operationId.toLowerCase()) {
    throw new Error("チーム作成の応答を確認できませんでした。");
  }
  return body.teamId.toLowerCase();
}
