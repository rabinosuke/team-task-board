import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { CompletedTicket } from "@team-task-board/board-contracts/tickets";
import { listTicketSummaries } from "./list-ticket-summaries";

export async function listCompletedTickets(
  employee: EmployeeIdentity,
  teamId: string,
): Promise<CompletedTicket[]> {
  const rows = await listTicketSummaries(employee, teamId, "completed");
  return rows.map((row): CompletedTicket => {
    if (row.workStatus !== "done" || !row.completedAt) {
      throw new Error("完了済みチケットのステータスと完了日時が一致しません。");
    }
    return {
      ...row,
      workStatus: row.workStatus,
      completedAt: row.completedAt.toISOString(),
      archivedAt: row.archivedAt?.toISOString() ?? null,
    };
  });
}
