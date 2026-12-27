import { WORK_STATUSES, WORK_STATUS_LABELS, type BoardColumn, type BoardTicket } from "@team-task-board/board-contracts/tickets";

// カードが0枚でも定義順にすべての列を返す。
export function buildBoardColumns(tickets: BoardTicket[]): BoardColumn[] {
  const columns: BoardColumn[] = WORK_STATUSES.map((workStatus) => ({
    workStatus, label: WORK_STATUS_LABELS[workStatus], tickets: [],
  }));

  // 列ごとに再検索せず、一度取得したチケットをSQLの並び順で振り分ける。
  const byStatus = new Map(columns.map((column) => [column.workStatus, column]));
  for (const ticket of tickets) {
    const column = byStatus.get(ticket.workStatus);
    if (!column) {
      throw new Error("チケットの作業フェーズに対応する列がありません。");
    }
    column.tickets.push(ticket);
  }
  return columns;
}
