import { isUuid } from "@team-task-board/validation";

// DBの区分、ボードの応答、選択肢の値をそろえる。
export const BOARD_SORT_ORDERS = ["newest_first", "oldest_first", "due_soonest"] as const;
export type BoardSortOrder = typeof BOARD_SORT_ORDERS[number];
export const DEFAULT_BOARD_SORT: BoardSortOrder = "newest_first";

export type BoardSortChange = {
  expectedViewerEmployeeId: string;
  expectedSortOrder: BoardSortOrder;
  sortOrder: BoardSortOrder;
};

export function isBoardSortOrder(value: unknown): value is BoardSortOrder {
  return BOARD_SORT_ORDERS.some(order => order === value);
}

export function isBoardSortChange(value: unknown): value is BoardSortChange {
  return !!value && typeof value === "object" && Object.keys(value).length === 3 &&
    "expectedViewerEmployeeId" in value && isUuid(value.expectedViewerEmployeeId) &&
    "expectedSortOrder" in value && isBoardSortOrder(value.expectedSortOrder) &&
    "sortOrder" in value && isBoardSortOrder(value.sortOrder);
}
