import { expect, test } from "vitest";
import { createSessionToken, hashSessionToken, isSessionToken } from "./session-token";

test("発行したトークンは従来と同じ43文字のBase64URLで、発行ごとに異なる", () => {
  const token = createSessionToken();
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(isSessionToken(token)).toBe(true);
  expect(createSessionToken()).not.toBe(token);
});

test("既存Cookieで使える文字を許可し、長さ違い・無効な文字・文字列以外は拒否する", () => {
  const token = "a".repeat(41) + "-_";
  expect(isSessionToken(token)).toBe(true);

  for (const value of [
    undefined, null, 123, [token], "", token.slice(1), token + "a",
    token.slice(1) + "=", token.slice(1) + "+", token.slice(1) + "\n",
  ]) {
    expect(isSessionToken(value)).toBe(false);
  }
});

test("保存済みのハッシュと照合できるSHA-256の16進表記を維持する", () => {
  // SHA-256の既知の計算結果で、アルゴリズムと表記を確認する。
  expect(hashSessionToken("abc")).toBe(
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});
