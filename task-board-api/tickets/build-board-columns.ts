import type { BoardColumn, BoardTicket } from "@team-task-board/board-contracts/tickets";

// 表示名と順番はここで決める。カードが0枚でもすべての列を返す。
export function buildBoardColumns(tickets: BoardTicket[]): BoardColumn[] {
  const columns: BoardColumn[] = [
    { workStatus: "todo", label: "未着手", tickets: [] },
    { workStatus: "in_progress", label: "作業中", tickets: [] },
    { workStatus: "done", label: "完了", tickets: [] },
  ];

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
