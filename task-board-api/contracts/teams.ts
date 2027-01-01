import { isUuid } from "@team-task-board/validation";

export { normalizeTeamName, parseTeamCreation, readCreatedTeam, teamNameHint, type TeamCreation } from "./team-creation.ts";

// ボードの役割コード。DBの区分と通信で同じ定義を使う。
export const TEAM_ROLES = ["leader", "member"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export type TeamSummary = {
  teamId: string;
  name: string;
  role: TeamRole;
};

export type TeamResponse = { team: TeamSummary };

export type TeamListResponse = {
  viewerEmployeeId: string;
  teams: TeamSummary[];
  // 個々のチームへの所属とは別の権限。所属が0件でも返す。
  permissions: {
    isCompanyAdmin: boolean;
    canCreateTeam: boolean;
  };
};

function isTeamSummary(value: unknown): value is TeamSummary {
  return (
    value !== null && typeof value === "object" &&
    "teamId" in value && isUuid(value.teamId) &&
    "name" in value && typeof value.name === "string" &&
    "role" in value && TEAM_ROLES.some((role) => role === value.role)
  );
}

export function readTeam(body: unknown): TeamSummary {
  if (!body || typeof body !== "object" || !("team" in body) || !isTeamSummary(body.team)) {
    throw new Error("チーム情報の応答形式が正しくありません");
  }
  return body.team;
}

export function readTeams(body: unknown): TeamListResponse {
  if (
    !body || typeof body !== "object" ||
    !("viewerEmployeeId" in body) || !isUuid(body.viewerEmployeeId) ||
    !("teams" in body) ||
    !Array.isArray(body.teams) || !body.teams.every(isTeamSummary) ||
    new Set(body.teams.map(team => team.teamId.toLowerCase())).size !== body.teams.length ||
    !("permissions" in body) || !body.permissions || typeof body.permissions !== "object" ||
    !("isCompanyAdmin" in body.permissions) || typeof body.permissions.isCompanyAdmin !== "boolean" ||
    !("canCreateTeam" in body.permissions) || typeof body.permissions.canCreateTeam !== "boolean"
  ) {
    throw new Error("チーム一覧の応答形式が正しくありません");
  }

  return {
    viewerEmployeeId: body.viewerEmployeeId,
    teams: body.teams,
    permissions: {
      isCompanyAdmin: body.permissions.isCompanyAdmin,
      canCreateTeam: body.permissions.canCreateTeam,
    },
  };
}
