import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { WORK_STATUSES, type BoardTicket, type WorkStatus } from "@team-task-board/board-contracts/tickets";
import { buildBoardColumns } from "./build-board-columns";

function card(workStatus: WorkStatus): BoardTicket {
  return {
    id: randomUUID(),
    title: "カード",
    workStatus,
    assigneeEmployeeId: null,
    assigneeName: null,
    dueDate: null,
    canChangeStatus: false,
    hasAttachments: false,
  };
}

test("全フェーズの列を返し、各列では検索順を保ち、各カードを一度だけ表示する", () => {
  const first = card("todo");
  const second = card("todo");
  const working = card("in_progress");
  const done = card("done");
  const columns = buildBoardColumns([working, first, done, second]);
  expect(columns).toEqual([
    { workStatus: "todo", label: "未着手", tickets: [first, second] },
    { workStatus: "in_progress", label: "作業中", tickets: [working] },
    { workStatus: "done", label: "完了", tickets: [done] },
  ]);
  expect(new Set(columns.map((column) => column.workStatus))).toEqual(new Set(WORK_STATUSES));
  // 別の社員が直後に開いた空のボードへ前のカードを持ち越さない。
  expect(buildBoardColumns([]).every((column) => column.tickets.length === 0)).toBe(true);
});
