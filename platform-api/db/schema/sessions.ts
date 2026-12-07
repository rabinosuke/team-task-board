import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { employees } from "./accounts";

// 社員がログインに成功するたびに、ログイン状態を1行保存する。
export const employeeSessions = pgTable("employee_sessions", {
  // このログイン状態を識別するID。PostgreSQLがUUIDを発行する。
  id: uuid("id").defaultRandom().primaryKey(),

  // ログインした社員の内部ID。
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id),

  // Cookieで渡すトークンをSHA-256でハッシュ化した値。照合に使う。
  tokenHash: text("token_hash").notNull().unique(),

  // ログインした日時。登録時にPostgreSQLが現在時刻を入れる。
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),

  // この時刻を過ぎると再ログインが必要。ログイン処理で値を入れる。
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),

  // ログアウトなどで無効にした日時。それまでは空欄。
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});