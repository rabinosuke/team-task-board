import { isUuid } from "@team-task-board/validation";
import { readTeam, type TeamSummary } from "./teams";
import { isNumberedTicket, isIsoDateTime, type TicketSummary } from "./ticket-base";

export type CompletedTicket = TicketSummary & {
  workStatus: "done";
  ticketNo: number;
  completedAt: string;
  archivedAt: string | null;
};

export type ArchivedTicket = TicketSummary & {
  ticketNo: number;
  archivedAt: string;
};

type TicketListResponse<T> = {
  team: TeamSummary & { viewerEmployeeId: string };
  tickets: T[];
};

export type CompletedTicketsResponse = TicketListResponse<CompletedTicket>;
export type ArchivedTicketsResponse = TicketListResponse<ArchivedTicket>;

function isArchivedTicket(value: unknown): value is ArchivedTicket {
  return isNumberedTicket(value) && !("completedAt" in value) &&
    "archivedAt" in value && isIsoDateTime(value.archivedAt);
}

function isCompletedTicket(value: unknown): value is CompletedTicket {
  return isNumberedTicket(value) && value.workStatus === "done" &&
    "completedAt" in value && isIsoDateTime(value.completedAt) &&
    "archivedAt" in value && (value.archivedAt === null || isIsoDateTime(value.archivedAt));
}

function readTicketList<T extends TicketSummary>(
  body: unknown,
  isEntry: (value: unknown) => value is T,
): TicketListResponse<T> {
  const team = readTeam(body);
  if (
    !("viewerEmployeeId" in team) || !isUuid(team.viewerEmployeeId) ||
    !body || typeof body !== "object" || !("tickets" in body) ||
    !Array.isArray(body.tickets) || !body.tickets.every(isEntry) ||
    new Set(body.tickets.map((ticket) => ticket.id.toLowerCase())).size !== body.tickets.length
  ) {
    throw new Error("チケット一覧の応答形式が正しくありません");
  }
  return { team: { ...team, viewerEmployeeId: team.viewerEmployeeId }, tickets: body.tickets };
}

export function readCompletedTickets(body: unknown): CompletedTicketsResponse {
  return readTicketList(body, isCompletedTicket);
}

export function readArchivedTickets(body: unknown): ArchivedTicketsResponse {
  return readTicketList(body, isArchivedTicket);
}
