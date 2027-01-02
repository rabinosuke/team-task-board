import assert from "node:assert/strict";
import test from "node:test";
import { passwordHint, validInitialPassword } from "@team-task-board/contracts/invitations";
import { validNewPassword, passwordHint as sharedHint } from "@team-task-board/contracts/password";
import { parseEmployeeRegistration, parseEmployeeCsv } from "@team-task-board/contracts/employees";
import { isLoginField } from "@team-task-board/contracts/auth";
import { hasLineBreak } from "@team-task-board/contracts/employee-registration";
import { fetchWithEmployeeSession } from "@team-task-board/contracts/server";

test("Node.jsから招待・共通パスワード検査・社員登録・サーバー用の公開名を直接読み込める", () => {
  assert.equal(isLoginField(" A B "), true);
  assert.equal(isLoginField("A\nB"), false);
  assert.equal(hasLineBreak("A\u2028B"), true);
  assert.equal(passwordHint, sharedHint);
  assert.equal(validInitialPassword, validNewPassword);
  for (const fn of [parseEmployeeRegistration, parseEmployeeCsv, fetchWithEmployeeSession]) {
    assert.equal(typeof fn, "function");
  }
});
