import { isUuid } from "@team-task-board/validation";
import { readTeam, TEAM_ROLES, type TeamRole, type TeamSummary } from "@team-task-board/board-contracts/teams";

export const CREATION_MODES = ["all_direct", "selected_direct", "approval_required"] as const;
export const SCOPES = ["leaders", "all_members", "selected_members"] as const;
export const PERMISSIONS = [
  "create_direct", "approve", "edit", "assign", "reassign", "unassign", "change_status", "delete_attachment", "archive",
] as const;
export type PermissionCode = typeof PERMISSIONS[number];
export type Scope = typeof SCOPES[number];
export type TeamRules = {
  creationMode: typeof CREATION_MODES[number];
  approvalScope: Scope;
  editScope: Scope;
  reassignScope: Scope;
  selfAssignEnabled: boolean;
};
export const RULE_KEYS = [
  "creationMode", "approvalScope", "editScope", "reassignScope", "selfAssignEnabled",
] as const;
export type RuleKey = keyof TeamRules;
export type SettingsMember = {
  membershipVersion: string;
  employeeId: string;
  name: string;
  role: TeamRole;
  permissions: PermissionCode[];
};
export type TeamSettings = {
  team: TeamSummary & { viewerEmployeeId: string };
  version: number;
  rules: TeamRules;
  members: SettingsMember[];
};
export type PermissionChange = { employeeId: string; code: PermissionCode; granted: boolean };
export type SettingsChange = {
  expectedViewerEmployeeId: string;
  version: number;
  rules: Partial<TeamRules>;
  permissions: PermissionChange[];
};

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function isVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
export function isPermission(code: unknown): code is PermissionCode {
  return PERMISSIONS.some(item => item === code);
}
function validRules(input: unknown): input is Partial<TeamRules> {
  if (!record(input)) return false;
  return Object.entries(input).every(([key, value]) => {
    switch (key) {
      case "creationMode": return CREATION_MODES.some(mode => mode === value);
      case "selfAssignEnabled": return typeof value === "boolean";
      case "approvalScope": case "editScope": case "reassignScope":
        return SCOPES.some(scope => scope === value);
      default: return false;
    }
  });
}

export type SettingsIssue =
  | { field: RuleKey | "version" | "expectedViewerEmployeeId" | "rules" | "form" }
  | { field: "permissions"; index?: number };

export function readSettingsIssue(value: unknown): SettingsIssue {
  if (!record(value)) return { field: "form" };
  const field = value.field;
  if (field === "permissions") {
    const index = value.index;
    return typeof index === "number" && Number.isSafeInteger(index) && index >= 0
      ? { field, index } : { field };
  }
  if (field === "version" || field === "expectedViewerEmployeeId" || field === "rules") return { field };
  return { field: RULE_KEYS.find(key => key === field) ?? "form" };
}

// 不正な値や別チームの社員情報を返さず、送信した差分のどこが問題かを示す。
export function parseSettingsChange(input: unknown): { change: SettingsChange } | { issue: SettingsIssue } {
  if (!record(input)) return { issue: { field: "form" } };
  const { version, expectedViewerEmployeeId, rules } = input;
  if (!isUuid(expectedViewerEmployeeId)) return { issue: { field: "expectedViewerEmployeeId" } };
  if (!isVersion(version)) return { issue: { field: "version" } };
  if (!validRules(rules)) {
    const field = record(rules) && RULE_KEYS.find(key => key in rules && !validRules({ [key]: rules[key] }));
    return { issue: { field: field || "rules" } };
  }
  if (!Array.isArray(input.permissions)) return { issue: { field: "permissions" } };
  if (Object.keys(input).length !== 4) return { issue: { field: "form" } };
  const permissions: PermissionChange[] = [];
  const seen = new Set<string>();
  for (const [index, item] of input.permissions.entries()) {
    if (!record(item) || Object.keys(item).length !== 3 || !isUuid(item.employeeId) ||
      !isPermission(item.code) || typeof item.granted !== "boolean") {
      return { issue: { field: "permissions", index } };
    }
    const key = item.employeeId.toLowerCase() + "/" + item.code;
    if (seen.has(key)) return { issue: { field: "permissions", index } };
    seen.add(key);
    permissions.push({ employeeId: item.employeeId, code: item.code, granted: item.granted });
  }
  return { change: { version, expectedViewerEmployeeId, rules, permissions } };
}

function isMember(value: unknown): value is SettingsMember {
  return record(value) && isUuid(value.employeeId) &&
    typeof value.membershipVersion === "string" && /^\d+$/.test(value.membershipVersion) &&
    TEAM_ROLES.some(role => role === value.role) &&
    typeof value.name === "string" && value.name.trim() !== "" &&
    Array.isArray(value.permissions) && value.permissions.every(isPermission) &&
    new Set(value.permissions).size === value.permissions.length;
}

export function readSettings(input: unknown, teamId: string): TeamSettings {
  const team = readTeam(input);
  const viewer = record(input) && record(input.team) ? input.team.viewerEmployeeId : null;
  if (team.teamId !== teamId.toLowerCase() || team.role !== "leader" || !record(input) ||
    !isVersion(input.version) || !validRules(input.rules) ||
    Object.keys(input.rules).length !== RULE_KEYS.length ||
    !Array.isArray(input.members) || !input.members.every(isMember) ||
    !isUuid(viewer) || !input.members.some(m => m.role === "leader" && m.employeeId === viewer) ||
    new Set(input.members.map(m => m.employeeId.toLowerCase())).size !== input.members.length) {
    throw new Error("チーム設定の応答形式が正しくありません。");
  }
  return { team: { ...team, viewerEmployeeId: viewer }, version: input.version, rules: input.rules as TeamRules, members: input.members };
}

// 画面の適用対象の案内と、APIによる承認・編集・担当変更の判定をそろえる。
export function allowsScope(leader: boolean, scope: Scope, granted: boolean) {
  return leader || scope === "all_members" || (scope === "selected_members" && granted);
}
