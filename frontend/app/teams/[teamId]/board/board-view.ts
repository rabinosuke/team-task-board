import type { BoardColumn, BoardTicket, WorkStatus } from "@team-task-board/board-contracts/tickets";

export type AssigneeFilter = "all" | "mine" | "unassigned";

// 通常表示は行の指定なし。担当者別の未割当行は null で区別する。
export function canDropTicket(ticket: BoardTicket, target: WorkStatus, rowId?: string | null) {
  return ticket.canChangeStatus && ticket.workStatus !== target &&
    (rowId === undefined || ticket.assigneeEmployeeId === rowId);
}

// 起票後の案内にも、カードの絞り込みと同じ判定を使う。
export function matchesAssignee(
  assigneeEmployeeId: string | null,
  filter: AssigneeFilter,
  viewerEmployeeId: string,
) {
  if (filter === "mine") return assigneeEmployeeId === viewerEmployeeId;
  if (filter === "unassigned") return assigneeEmployeeId === null;
  return true;
}

// カードだけを絞り込み、0件になった列もAPIと同じ順で残す。
export function filterColumns(
  columns: BoardColumn[],
  filter: AssigneeFilter,
  viewerEmployeeId: string,
): BoardColumn[] {
  if (filter === "all") return columns;

  return columns.map((column) => ({
    ...column,
    tickets: column.tickets.filter((ticket) =>
      matchesAssignee(ticket.assigneeEmployeeId, filter, viewerEmployeeId),
    ),
  }));
}

type AssigneeRow = Pick<BoardTicket, "assigneeEmployeeId" | "assigneeName"> & {
  columns: BoardColumn[];
};

// 絞り込み後の全列から、同じ担当者のカードを横一列にまとめる。
export function groupByAssignee(columns: BoardColumn[], viewerEmployeeId: string) {
  // 同姓同名でも社員IDが違えば別の行。nullだけが未割当の行になる。
  const rows = new Map<string | null, AssigneeRow>();

  for (const [index, column] of columns.entries()) {
    for (const ticket of column.tickets) {
      const { assigneeEmployeeId, assigneeName } = ticket;
      let row = rows.get(assigneeEmployeeId);
      if (!row) {
        row = {
          assigneeEmployeeId,
          assigneeName,
          columns: columns.map(({ workStatus, label }) => ({ workStatus, label, tickets: [] })),
        };
        rows.set(assigneeEmployeeId, row);
      }
      // APIの並び順を保つため、元の列と同じ位置に順番に追加する。
      row.columns[index].tickets.push(ticket);
    }
  }

  // 未割当 → 自分 → 氏名順 → 氏名未取得。同じ氏名のときはID順。
  return Array.from(rows.values()).sort((a, b) => {
    const left = a.assigneeEmployeeId;
    const right = b.assigneeEmployeeId;
    if (left === right) return 0;
    if (left === null) return -1;
    if (right === null) return 1;
    if (left === viewerEmployeeId) return -1;
    if (right === viewerEmployeeId) return 1;
    if (a.assigneeName === null && b.assigneeName !== null) return 1;
    if (a.assigneeName !== null && b.assigneeName === null) return -1;
    const byName = (a.assigneeName ?? "").localeCompare(b.assigneeName ?? "", "ja");
    return byName || left.localeCompare(right);
  });
}
