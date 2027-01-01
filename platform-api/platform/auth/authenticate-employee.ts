import { verifyPassword } from "@/lib/auth/password";
import { findEmployeeForLogin } from "./find-employee-for-login";

export async function authenticateEmployee(
  companyCode: string,
  employeeCode: string,
  password: string,
) {
  // 入力された会社IDと社員IDで、社員を探す。
  const employee = await findEmployeeForLogin(companyCode, employeeCode);

  // 社員が見つからない、利用開始前、ハッシュが未登録のいずれかなら認証失敗。
  if (!employee || !employee.activatedAt || !employee.passwordHash) {
    return null;
  }

  // 保存済みのハッシュと、画面から受け取ったパスワードを照合する。
  const passwordMatches = await verifyPassword(employee.passwordHash, password);

  // 照合に使った値は、セッション発行直前の再確認だけに使う。
  return passwordMatches ? { employeeId: employee.employeeId, passwordHash: employee.passwordHash } : null;
}
