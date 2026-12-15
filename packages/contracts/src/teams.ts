import { isUuid } from "@team-task-board/validation";

// DBに保存する値と、APIが返す役割を同じ定義から作る。
export const TEAM_ROLES = ["leader", "member"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export type TeamSummary = {
  teamId: string;
  name: string;
  role: TeamRole;
};

export type TeamResponse = { team: TeamSummary };
export type TeamListResponse = { teams: TeamSummary[] };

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

export function readTeams(body: unknown): TeamSummary[] {
  if (
    !body || typeof body !== "object" || !("teams" in body) ||
    !Array.isArray(body.teams) || !body.teams.every(isTeamSummary)
  ) {
    throw new Error("チーム一覧の応答形式が正しくありません");
  }
  return body.teams;
}
