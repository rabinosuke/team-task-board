import { expect, test } from "vitest";
import { isUuid } from "./is-uuid";

test("大文字・小文字どちらのUUIDも受け取る", () => {
  const uuid = "ad1de164-5094-4cd1-981c-7d4a68af48fa";
  expect(isUuid(uuid)).toBe(true);
  expect(isUuid(uuid.toUpperCase())).toBe(true);
});

test("桁違い・区切り違い・16進数以外・余分な文字・文字列以外を拒否する", () => {
  const uuid = "ad1de164-5094-4cd1-981c-7d4a68af48fa";
  for (const value of [
    uuid.slice(1), uuid.replace("-", ""), "z" + uuid.slice(1),
    uuid + "\n", " " + uuid, "", null, undefined, 123, [uuid],
  ]) {
    expect(isUuid(value)).toBe(false);
  }
});
