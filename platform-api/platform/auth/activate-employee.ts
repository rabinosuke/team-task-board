import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import { employees } from "@/db/schema/accounts";
import { employeeAuthTokens as tokens } from "@/db/schema/employee-auth-tokens";
import { hashPassword } from "@/lib/auth/password";
import { hashSessionToken } from "./session-token";
import { employeeIsActive } from "./employee-activation";

export async function activateEmployee(token: string, password: string) {
  const db = getDb();
  const usable = and(
    eq(tokens.tokenHash, hashSessionToken(token)), eq(tokens.purpose, "invite"),
    isNull(tokens.usedAt), isNull(tokens.revokedAt), gt(tokens.expiresAt, sql`clock_timestamp()`),
  );
  // 無効なリンクではハッシュを計算しない。計算中は社員の更新を止めない。
  const [link] = await db.select({ employeeId: tokens.employeeId }).from(tokens).where(usable);
  if (!link) return false;
  const passwordHash = await hashPassword(password);
  return db.transaction(async tx => {
    const target = eq(employees.id, link.employeeId);
    const [employee] = await tx.select({ invited: employees.invitedAt, active: employeeIsActive })
      .from(employees).where(target).for("update");
    if (!employee?.invited || employee.active) return false;
    // 発行時と同じ順番でロックし、待機中の再発行・失効・利用開始をここで判定する。
    const [used] = await tx.update(tokens).set({ usedAt: sql`clock_timestamp()` })
      .where(and(usable, eq(tokens.employeeId, link.employeeId))).returning({ id: tokens.id });
    if (!used) return false;
    await tx.update(employees).set({ passwordHash, activatedAt: sql`clock_timestamp()` }).where(target);
    return true;
  });
}
