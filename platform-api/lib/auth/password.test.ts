import { expect, test } from "vitest";
import { hashPassword, verifyPassword } from "@/lib/auth/password";

test("正しいパスワードなら true を返す", async () => {
  const password = "test-password";

  // テスト中に、DBに保存されるものと同じ形式のハッシュを作る。
  const storedHash = await hashPassword(password);

  // ハッシュと元のパスワードを照合し、結果を受け取る。
  const result = await verifyPassword(storedHash, password);

  // 実際の結果が true なら、このテストは合格。
  expect(result).toBe(true);
});

test("間違ったパスワードなら false を返す", async () => {
  // 正しいパスワードから、保存用のハッシュを作る。
  const storedHash = await hashPassword("correct-password");

  // 保存用のハッシュに対して、別のパスワードを入力する。
  const result = await verifyPassword(storedHash, "wrong-password");

  expect(result).toBe(false);
});