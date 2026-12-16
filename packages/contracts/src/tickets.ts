import type { TeamSummary } from "./teams";

// この順にボードへ列を並べる。日本語の表示名は画面側で定義する。
export const WORK_STATUSES = ["todo", "in_progress", "done"] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];

// 起票申請中のチケットはボードに出さないため、workStatusは必ず入る。
export type BoardTicket = {
  id: string;
  workStatus: WorkStatus;
  title: string;
  assigneeEmployeeId: string | null;
  // 未割当の場合と、同じ会社の担当者が見つからない場合はnull。
  assigneeName: string | null;
  dueDate: string | null;
};

export type BoardResponse = {
  team: TeamSummary;
  tickets: BoardTicket[];
};
