import * as argon2 from "argon2";

// パスワード設定時に、DBへ保存するハッシュ文字列を作る。
export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
  });
}

// ログイン時に、DBのハッシュと入力されたパスワードを照合する。
export async function verifyPassword(
  storedHash: string,
  inputPassword: string,
): Promise<boolean> {
  // 第1引数はDBに保存したハッシュ、第2引数は画面で入力したパスワード。
  return argon2.verify(storedHash, inputPassword);
}