import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { ArchivedTicket } from "@team-task-board/board-contracts/tickets";
import { listTicketSummaries } from "./list-ticket-summaries";

export async function listArchivedTickets(
  employee: EmployeeIdentity,
  teamId: string,
): Promise<ArchivedTicket[]> {
  const rows = await listTicketSummaries(employee, teamId, "archived");
  return rows.map(({ completedAt: _, archivedAt, workStatus, ...ticket }) => {
    if (!archivedAt || !workStatus) throw new Error("アーカイブ日時または作業フェーズがありません。");
    return { ...ticket, workStatus, archivedAt: archivedAt.toISOString() };
  });
}
