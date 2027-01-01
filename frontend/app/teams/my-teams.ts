import { readTeams } from "@team-task-board/board-contracts/teams";
import { readRequests } from "@team-task-board/board-contracts/requests";
import { readArchivedTickets, readBoard, readCompletedTickets } from "@team-task-board/board-contracts/tickets";

function readTeamResponse(path: string, signal: AbortSignal) {
  return fetch(path, {
    cache: "no-store", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
}

// 所属・作成権限とログイン中の本人を同じ応答で確認する。
export async function fetchMyTeams(signal: AbortSignal) {
  const response = await readTeamResponse("/api/teams", signal);
  if (response.status === 401) return null;
  if (response.status !== 200) throw new Error("現在の所属を確認できません。");
  return readTeams(await response.json());
}

async function fetchTeamView<T extends { team: { teamId: string } }>(
  teamId: string, path: string, signal: AbortSignal, parse: (body: unknown) => T,
) {
  const response = await readTeamResponse(`/api/teams/${encodeURIComponent(teamId)}/${path}`, signal);
  if (response.status === 401) return null;
  if (response.status === 404) return "not-found" as const;
  if (response.status !== 200) throw new Error("チームの情報を取得できません。");
  const data = parse(await response.json());
  if (data.team.teamId.toLowerCase() !== teamId.toLowerCase()) throw new Error("チームが一致しません。");
  return data;
}

export function fetchBoard(teamId: string, signal: AbortSignal) {
  return fetchTeamView(teamId, "board", signal, readBoard);
}

export type ListSource = "completed" | "archived" | "requests";

export async function fetchTicketList(teamId: string, source: ListSource, signal: AbortSignal) {
  switch (source) {
    case "requests":
      return fetchTeamView(teamId, source, signal, readRequests);
    case "completed":
      return fetchTeamView(teamId, "tickets/completed", signal, body => ({ ...readCompletedTickets(body), source }));
    case "archived":
      return fetchTeamView(teamId, "tickets/archived", signal, body => ({ ...readArchivedTickets(body), source }));
  }
}
