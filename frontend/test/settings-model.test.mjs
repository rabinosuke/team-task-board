import test from "node:test";
import assert from "node:assert/strict";
import { reviewMembership } from "../app/teams/[teamId]/members/member-review.ts";
import { review, reapply, restorablePermissions, scopeFor } from "../app/teams/[teamId]/settings/settings-model.ts";

const leader = "11111111-1111-4111-8111-111111111111";
const first = "22222222-2222-4222-8222-222222222222";
const second = "33333333-3333-4333-8333-333333333333";
const base = {
  team: { teamId: "team", viewerEmployeeId: leader }, version: 1,
  rules: { creationMode: "approval_required", approvalScope: "all_members",
    editScope: "leaders", reassignScope: "selected_members", selfAssignEnabled: true },
  members: [
    { employeeId: leader, isActivated: true, role: "leader", name: "責任者", permissions: [] },
    { employeeId: first, isActivated: true, role: "member", name: "社員A", permissions: ["approve", "edit"] },
    { employeeId: second, isActivated: true, role: "member", name: "社員B", permissions: [] },
  ],
};

test("起票・承認・編集・引き継ぎと独立した個別権限の適用範囲を区別する", () => {
  for (const creationMode of ["all_direct", "selected_direct", "approval_required"]) {
    assert.equal(scopeFor({ ...base.rules, creationMode }, "create_direct"),
      creationMode === "all_direct" ? "all_members" : "selected_members");
  }
  for (const [code, scope] of Object.entries({ approve: "all_members", edit: "leaders", reassign: "selected_members" })) {
    assert.equal(scopeFor(base.rules, code), scope);
  }
  for (const code of ["assign", "change_status", "archive", "delete_attachment", "unassign"]) {
    assert.equal(scopeFor(base.rules, code), "selected_members");
  }
});

test("全員から指定者に戻すと、承認を続ける人と履歴を見られなくなる人の両方が分かる", () => {
  const { change, lines, warnings } = review(base, { ...base, rules: { ...base.rules, approvalScope: "selected_members" } });
  assert.deepEqual(change, { version: 1, expectedViewerEmployeeId: leader, rules: { approvalScope: "selected_members" }, permissions: [] });
  assert.ok(lines.some(line => line.text.includes("適用対象") && line.text.includes("社員A") && !line.text.includes("社員B")));
  assert.ok(warnings.some(line => line.text.includes("見られなくなる") && line.text.includes("社員B")));
});

test("同じ表示文字列でも変更行のキーは操作と完全な社員IDで区別する", () => {
  const members = base.members.map(m => ({ ...m, name: "同じ名前" }));
  const draft = { ...base, members: members.map(m => ({ ...m, permissions: [...m.permissions, "archive"] })) };
  const { lines, change } = review({ ...base, members }, draft);
  assert.equal(change.permissions.length, 2);
  assert.equal(lines.length, 2);
  assert.notEqual(lines[0].key, lines[1].key);
  for (const id of [first, second]) assert.ok(lines.some(l => l.key.includes(id) && l.key.includes("archive")));
});

test("指定者ゼロ・適用外の解除・無変更の差分を区別する", () => {
  assert.deepEqual(review(base, base).lines, []);
  const draft = { ...base, members: base.members.map(m => ({ ...m, permissions: [] })) };
  const result = review(base, draft);
  assert.equal(result.change.permissions.length, 2);
  assert.ok(result.lines.some(line => line.text.includes("全員が対象のまま")));
  assert.ok(result.lines.some(line => line.text.includes("適用外")));
  assert.equal(result.warnings.length, 0);
  const empty = review(base, { ...draft, rules: { ...base.rules, approvalScope: "selected_members" } });
  assert.ok(empty.lines.some(line => line.text.includes("適用対象") && line.text.includes("リーダーのみ")));
});

test("再加入した社員への古い権限付与だけを変更案から除く", () => {
  const previous = { ...base, members: base.members.map(m => ({ ...m, membershipVersion: "1" })) };
  const latest = { ...previous, members: previous.members.map(m => m.employeeId === first ? { ...m, membershipVersion: "2" } : m) };
  const permissions = [first, second].map(employeeId => ({ employeeId, code: "archive", granted: true }));
  assert.deepEqual(restorablePermissions(previous, latest, { permissions }), [permissions[1]]);
});

test("競合で別の変更を残し、脱退者・昇格者の指定を復元せず、旧版や別の社員の入力を再利用しない", () => {
  const permissions = [first, second].map(employeeId => ({ employeeId, code: "archive", granted: true }));
  const change = { version: 1, expectedViewerEmployeeId: leader, rules: { editScope: "all_members" }, permissions };
  const latest = { ...base, version: 3, rules: { ...base.rules, selfAssignEnabled: false } };
  const proposed = reapply(latest, change);
  assert.equal(proposed.rules.selfAssignEnabled, false);
  assert.equal(proposed.version, 3);
  assert.deepEqual(proposed.members[1].permissions, ["approve", "edit", "archive"]);
  assert.deepEqual(latest.members[1].permissions, ["approve", "edit"]);
  const changed = { ...latest, members: [base.members[0], { ...base.members[1], role: "leader" }] };
  assert.deepEqual(review(changed, reapply(changed, change)).change.permissions, []);
  assert.equal(reapply(latest, { ...change, expectedViewerEmployeeId: second }), latest);
});

test("役割変更の確認は全体ルールと保持する個別指定から申請履歴の影響を表示する", () => {
  const change = { action: "promote", employeeId: first, expectedViewerEmployeeId: leader, version: 1 };
  const promoted = base.members.map(m => m.employeeId === first ? { ...m, role: "leader" } : m);
  for (const [approvalScope, keep] of [["leaders", false], ["all_members", true], ["selected_members", true]]) {
    const data = { ...base, rules: { ...base.rules, approvalScope } };
    const up = reviewMembership(data, change);
    assert.deepEqual(up.transition, { from: "メンバー", to: "リーダー", retained: ["approve", "edit"] });
    assert.match(up.impact, keep ? /引き続き/ : /閲覧できるように/);
    const down = reviewMembership({ ...data, members: promoted }, { ...change, action: "demote" });
    assert.deepEqual(down.transition, { from: "リーダー", to: "メンバー", retained: ["approve", "edit"] });
    assert.match(down.impact, keep ? /引き続き/ : /閲覧できなく/);
  }
});

test("古い版・別の本人・不在・変更済み・最後のリーダーの確認を無効にする", () => {
  const data = { ...base, handoffs: [{ assigneeEmployeeId: first }] };
  const change = { action: "demote", employeeId: leader, expectedViewerEmployeeId: leader, version: 1 };
  for (const override of [
    {}, { action: "remove" }, { employeeId: first }, { employeeId: "unknown" },
    { action: "promote", employeeId: first, version: 2 }, { action: "promote", employeeId: first, expectedViewerEmployeeId: second },
    { action: "remove", employeeId: first },
  ]) assert.equal(reviewMembership(data, { ...change, ...override }), null);
  assert.ok(reviewMembership(data, { ...change, action: "promote", employeeId: first }));
});

test("未開始の社員を昇格できず、未開始のリーダーを後任に数えない", () => {
  const change = { action: "promote", employeeId: first, expectedViewerEmployeeId: leader, version: 1 };
  const members = base.members.map(m => m.employeeId === first ? { ...m, isActivated: false } : m);
  assert.equal(reviewMembership({ ...base, members }, change), null);
  const data = { ...base, members: members.map(m => m.employeeId === first ? { ...m, role: "leader" } : m) };
  for (const action of ["demote", "remove"]) {
    assert.equal(reviewMembership(data, { ...change, action, employeeId: leader }), null);
  }
  assert.ok(reviewMembership(data, { ...change, action: "demote" }));
});
