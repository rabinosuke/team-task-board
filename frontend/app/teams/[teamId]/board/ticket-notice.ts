import type { TicketDetail } from "@team-task-board/board-contracts/tickets";

// 状態や移動先を案内する場合だけ、案内の前提になった値を保持する。
type ActionState = Pick<TicketDetail, "workStatus" | "archivedAt" | "assigneeEmployeeId">;
export type ActionNotice = { error: boolean; text: string; expected?: ActionState & { assignment: boolean } };

export type ListSource = "board" | "completed" | "archived";

function shouldBeListed(ticket: ActionState, source: ListSource) {
  if (source === "archived") return ticket.archivedAt !== null;
  if (source === "completed") return ticket.workStatus === "done";
  // 古い完了分はボードに出ない。消失だけでアーカイブとは判断しない。
  return ticket.archivedAt === null && ticket.workStatus !== "done";
}

export function currentNotice(notice: ActionNotice | null, latest: ActionState | null, source: ListSource) {
  const expected = notice?.expected;
  if (!latest) return expected && shouldBeListed(expected, source) ? null : notice;
  if (expected && (expected.archivedAt !== latest.archivedAt || expected.workStatus !== latest.workStatus ||
    (expected.assignment && expected.assigneeEmployeeId !== latest.assigneeEmployeeId))) return null;
  return notice;
}

// 保存応答を待つ間に、元の状態から別の状態へ移ったことを記録する。
// 送信前と同じ状態を読み直しただけなら、まだ成否を判断しない。
export function trackTicketChange(original: ActionState, source: ListSource, assignment: boolean) {
  let observed = original;
  let changed = false;
  let missing = false;
  let superseded = false;

  function matches(a: ActionState, b: ActionState) {
    return a.archivedAt === b.archivedAt && a.workStatus === b.workStatus &&
      (!assignment || a.assigneeEmployeeId === b.assigneeEmployeeId);
  }

  return {
    observe(next: ActionState | null) {
      if (!next) {
        if (shouldBeListed(observed, source)) missing = true;
        return;
      }
      if (!matches(observed, next)) {
        if (changed) superseded = true;
        changed = true;
        observed = next;
      }
    },
    accepts(saved: ActionState) {
      return !superseded && (!missing || !shouldBeListed(saved, source)) && (!changed || matches(observed, saved));
    },
  };
}
