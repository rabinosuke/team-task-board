import { sql } from "drizzle-orm";
import { check, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { employees } from "./accounts";

// メールに載せる値は保存しない。未使用のリンクは社員・用途ごとに1つ。
export const employeeAuthTokens = pgTable("employee_auth_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id").notNull().references(() => employees.id),
  purpose: text("purpose", { enum: ["invite", "password_reset"] }).notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, t => [
  check("employee_auth_tokens_purpose", sql`${t.purpose} in ('invite', 'password_reset')`),
  check("employee_auth_tokens_expiry", sql`${t.createdAt} < ${t.expiresAt}`),
  check("employee_auth_tokens_end", sql`${t.usedAt} is null or ${t.revokedAt} is null`),
  uniqueIndex("employee_auth_tokens_open").on(t.employeeId, t.purpose)
    .where(sql`${t.usedAt} is null and ${t.revokedAt} is null`),
]);
