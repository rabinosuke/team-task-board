import assert from "node:assert/strict";
import test from "node:test";
import { labelTeams, describeCreationCheck } from "../app/teams/team-list.ts";

const first = { teamId: "abcdef01-0000-4000-8000-000000000001", name: "開  発か\u3099", role: "leader" };
const second = { ...first, teamId: "abcdef01-0000-4000-8000-000000000002" };
const third = { ...first, name: "開 発が", teamId: "12345678-0000-4000-8000-000000000003" };
const check = { viewer: "ABC", name: first.name, previousIds: new Set([first.teamId]) };

test("同名や読み上げで紛らわしいチームは表示名を保ち、IDの先頭が重なっても区別する", () => {
  assert.equal(labelTeams([first])[0].code, null);
  const rows = labelTeams([first, second, third]);
  assert.equal(rows[0].name, first.name);
  assert.deepEqual(rows.map(row => row.code), [first.teamId, second.teamId, "12345678"]);
  assert.deepEqual(rows.map(row => row.teamId), [first.teamId, second.teamId, third.teamId]);
});

test("結果不明の一覧では同じ本人だけに同名数と新しく見えたIDを伝える", () => {
  const rows = labelTeams([first, second, third]);
  assert.equal(describeCreationCheck(check, "別の社員", rows), null);
  assert.equal(describeCreationCheck(null, "abc", rows), null);
  const text = describeCreationCheck(check, "abc", rows);
  assert.match(text, /同名のチームが2件/);
  assert.ok(text.includes(second.teamId) && !text.includes(first.teamId));
  assert.match(describeCreationCheck(check, "abc", []), /処理中の可能性/);
  assert.match(describeCreationCheck(check, "abc", labelTeams([first])), /処理中の可能性/);
  assert.match(describeCreationCheck(check, "abc", labelTeams([second])), /作成結果は未確認/);
});
