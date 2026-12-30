import { isUuid } from "@team-task-board/validation";

export type TeamCreationGrants = { viewerEmployeeId: string; grantedEmployeeIds: string[] };
export type GrantChange = {
  expectedViewerEmployeeId: string;
  employeeId: string;
  action: "grant" | "revoke";
};

export function readTeamCreationGrants(value: unknown): TeamCreationGrants {
  const invalid = () => new Error("チーム作成権限の応答が正しくありません。");
  if (!value || typeof value !== "object" ||
      !("viewerEmployeeId" in value) || !isUuid(value.viewerEmployeeId) ||
      !("grantedEmployeeIds" in value) || !Array.isArray(value.grantedEmployeeIds) ||
      !value.grantedEmployeeIds.every(isUuid)) throw invalid();
  const grantedEmployeeIds = value.grantedEmployeeIds.map(id => id.toLowerCase());
  if (new Set(grantedEmployeeIds).size !== grantedEmployeeIds.length) throw invalid();
  return { viewerEmployeeId: value.viewerEmployeeId.toLowerCase(), grantedEmployeeIds };
}

export function parseGrantChange(value: unknown): GrantChange | null {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 3 ||
      !("expectedViewerEmployeeId" in value) || !isUuid(value.expectedViewerEmployeeId) ||
      !("employeeId" in value) || !isUuid(value.employeeId) ||
      !("action" in value) || (value.action !== "grant" && value.action !== "revoke")) return null;
  return {
    expectedViewerEmployeeId: value.expectedViewerEmployeeId.toLowerCase(),
    employeeId: value.employeeId.toLowerCase(),
    action: value.action,
  };
}
