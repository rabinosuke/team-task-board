import { and, eq } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import { companies, employees } from "@/db/schema/accounts";

// ログイン画面に入力された会社IDと社員IDで、社員を探す。
export async function findEmployeeForLogin(
  companyCode: string,
  employeeCode: string,
) {
    // ログインで社員を検索するときに、DB操作に使うDrizzleを取得する。
  const db = getDb();
  const [employee] = await db
    // ログイン処理で使う3項目を取得する。
    .select({
      employeeId: employees.id,
      passwordHash: employees.passwordHash,
      activatedAt: employees.activatedAt,
    })
    .from(employees)
    // 社員が所属する会社を、DB内部の会社IDで結び付ける。
    .innerJoin(companies, eq(employees.companyId, companies.id))
    // 画面から入力された会社IDと社員IDの両方が一致する行を探す。
    .where(
      and(
        eq(companies.companyCode, companyCode),
        eq(employees.employeeCode, employeeCode),
      ),
    )
    .limit(1);

  // 該当する社員がいなければ null を返す。
  return employee ?? null;
}