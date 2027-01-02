import assert from "node:assert/strict";
import test from "node:test";
import { differentEdit } from "../app/teams/[teamId]/board/ticket-draft.ts";
import { currentNotice, trackTicketChange } from "../app/teams/[teamId]/board/ticket-notice.ts";
import { canDropTicket, filterColumns, groupByAssignee } from "../app/teams/[teamId]/board/board-view.ts";

// 画面での振り分けに使う項目だけを用意する。
const viewer = "me";
function ticket(id, assigneeEmployeeId, assigneeName = null) {
  return { id, assigneeEmployeeId, assigneeName };
}

const columns = [
  {
    workStatus: "todo", label: "未着手",
    tickets: [
      ticket(1, "b", "田中"),
      ticket(2, viewer, "田中"),
      ticket(3, "missing"),
      ticket(4, "a", "田中"),
      ticket(5, viewer, "田中"),
    ],
  },
  {
    workStatus: "in_progress", label: "作業中",
    tickets: [ticket(6, null), ticket(7, "a", "田中"), ticket(8, "z", "あおい")],
  },
  { workStatus: "done", label: "完了", tickets: [] },
];

function idsByColumn(columns) {
  return columns.map((column) => column.tickets.map((ticket) => ticket.id));
}

test("本人と同姓同名の別人を区別し、氏名未取得は未割当に含めない", () => {
  assert.deepEqual(idsByColumn(filterColumns(columns, "mine", viewer)), [[2, 5], [], []]);
  assert.deepEqual(idsByColumn(filterColumns(columns, "unassigned", viewer)), [[], [6], []]);
});

test("行は未割当・自分・氏名順・氏名未取得の順。別の列でも同じ担当者は同じ行になる", () => {
  const rows = groupByAssignee(columns, viewer);
  assert.deepEqual(rows.map((row) => row.assigneeEmployeeId), [null, viewer, "z", "a", "b", "missing"]);
  assert.deepEqual(idsByColumn(rows[3].columns), [[4], [7], []]);
  assert.deepEqual(idsByColumn(rows[1].columns), [[2, 5], [], []]);
});

test("どの絞り込みでも表示切り替えでカードの重複・欠落・列移動が起きない", () => {
  const before = structuredClone(columns);
  for (const filter of ["all", "mine", "unassigned"]) {
    const visible = filterColumns(columns, filter, viewer);
    const rows = groupByAssignee(visible, viewer);
    for (const [index, column] of visible.entries()) {
      const grouped = rows.flatMap((row) => row.columns[index].tickets);
      assert.deepEqual(grouped.map((t) => t.id).sort(), column.tickets.map((t) => t.id).sort());
    }
  }
  assert.deepEqual(columns, before);
});

test("通常は別の列、担当者別は同じ担当行の別の列だけに移動できる", () => {
  const card = { ...ticket(1, viewer), workStatus: "todo", canChangeStatus: true };
  for (const target of ["in_progress", "done"]) {
    assert.equal(canDropTicket(card, target), true);
    assert.equal(canDropTicket(card, target, viewer), true);
    assert.equal(canDropTicket(card, target, "other"), false);
    assert.equal(canDropTicket(card, target, null), false);
    assert.equal(canDropTicket({ ...card, canChangeStatus: false }, target), false);
  }
  assert.equal(canDropTicket(card, "todo"), false);
  assert.equal(canDropTicket(card, "todo", viewer), false);
});

test("未割当行と通常表示を区別し、担当者名が同じでも他人の行には移せない", () => {
  const card = { ...ticket(1, null), workStatus: "done", canChangeStatus: true };
  assert.equal(canDropTicket(card, "todo", null), true);
  assert.equal(canDropTicket(card, "todo", viewer), false);
  assert.equal(canDropTicket(card, "todo"), true);
  const named = { ...card, assigneeEmployeeId: "a", assigneeName: "田中" };
  assert.equal(canDropTicket(named, "todo", "b"), false);
});

test("該当するカードが0件なら空の3列を保ち、担当者の行を作らない", () => {
  const empty = filterColumns(columns, "mine", "another");
  assert.deepEqual(idsByColumn(empty), [[], [], []]);
  assert.deepEqual(groupByAssignee(empty, "another"), []);
});

test("保存前の再取得と別の変更を区別し、同じ値に戻っても案内を復活させない", () => {
  const before = { workStatus: "todo", archivedAt: null, assigneeEmployeeId: null };
  const saved = { ...before, workStatus: "in_progress" };
  const watch = trackTicketChange(before, "board", false);
  watch.observe(before);
  assert.equal(watch.accepts(saved), true);
  watch.observe(saved);
  assert.equal(watch.accepts(saved), true);
  watch.observe({ ...before, workStatus: "done" });
  watch.observe(saved);
  assert.equal(watch.accepts(saved), false);
  const assignment = trackTicketChange(before, "board", true);
  assignment.observe({ ...before, assigneeEmployeeId: "別の担当" });
  assert.equal(assignment.accepts({ ...before, assigneeEmployeeId: "本人" }), false);
});

test("一覧からの消失は、その一覧に残るはずの操作だけ案内を取り消す", () => {
  const expected = { workStatus: "todo", archivedAt: null, assigneeEmployeeId: null, assignment: false };
  const restored = { text: "解除", error: false, expected };
  const archived = { ...restored, expected: { ...expected, archivedAt: "2027-01-02" } };
  assert.equal(currentNotice(restored, null, "board"), null);
  assert.equal(currentNotice(archived, null, "board"), archived);
  assert.equal(currentNotice(restored, null, "archived"), restored);
  assert.equal(currentNotice(archived, null, "archived"), null);
  const done = { ...restored, expected: { ...expected, workStatus: "done" } };
  assert.equal(currentNotice(done, null, "board"), done);
  assert.equal(currentNotice(done, null, "completed"), null);
});

test("編集の復元判定は説明の改行形式だけの差を無視し、元の入力と比較元を保持する", () => {
  const saved = Object.freeze({ title: "旧\r\n題", description: "一\r\n二\r三", dueDate: null });
  const input = Object.freeze({ ...saved, description: "一\n二\n三", dueDate: "" });
  assert.equal(differentEdit(null, saved), null);
  assert.equal(differentEdit(input, saved), null);
  assert.equal(differentEdit({ ...input, description: "" }, { ...saved, description: null }), null);
  for (const change of [{ title: "旧\n題" }, { description: "一\n二\n三 " }, { dueDate: "2028-01-01" }]) {
    const edited = { ...input, ...change };
    assert.equal(differentEdit(edited, saved), edited);
  }
});
