import { sql } from "drizzle-orm";
import type { getDb } from "./index";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

// どちらのAPIでも操作者の資格を先に確保し、管理者交代と保存が行き違わないようにする。
export async function lockCompanyAdmin(tx: Transaction, companyId: string, employeeId: string) {
  const check = await tx.execute<{ allowed: boolean }>(
    sql`select public.lock_company_admin(${companyId}, ${employeeId}) as allowed`,
  );
  return check.rows[0]?.allowed === true;
}
