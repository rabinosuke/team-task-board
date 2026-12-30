import { boolean, foreignKey, pgTable, pgView, text, timestamp, unique, uuid, type ForeignKeyBuilder } from "drizzle-orm/pg-core";

// SaaS運営者を1人につき1行保存するテーブル。
export const operators = pgTable("operators", {
  // 運営者の内部ID。登録時にPostgreSQLがUUIDを発行する。
  // primaryKey() は、この列で1行を識別するという指定。
  id: uuid("id").defaultRandom().primaryKey(),

  // ログイン用のメールアドレス。必須で、同じ値は重複登録できない。
  email: text("email").notNull().unique(),

  // パスワード照合に使うハッシュ値。登録時に必須。
  passwordHash: text("password_hash").notNull(),
});

// 登録した会社を1社につき1行保存する。
export const companies = pgTable("companies", {
  // DBの中で会社を識別するID。PostgreSQLがUUIDを自動発行する。
  id: uuid("id").defaultRandom().primaryKey(),

  // 社員がログイン画面に入力する会社ID。先頭の0を残せるように文字列で持つ。
  // 同じ会社IDはサービス内で重複登録できない。
  companyCode: text("company_code").notNull().unique(),

  // 会社一覧などに表示する会社名。登録時に必須。
  name: text("name").notNull(),

  // この会社を登録したSaaS運営者のID。
  // operatorsに実在するIDだけを保存できる。
  createdByOperatorId: uuid("created_by_operator_id")
    .notNull()
    .references(() => operators.id),

  // 最初の会社管理者の社員ID。会社を先に登録できるよう、空欄を許可する。
  initialAdminEmployeeId: uuid("initial_admin_employee_id"),

  // 会社を登録した日時。登録時にPostgreSQLが現在時刻を入れる。
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}, (table): ForeignKeyBuilder[] => [
  // 会社IDと最初の管理者IDをセットで照合する。
  // 同じ会社に所属する社員だけを、最初の管理者として指定できる。
  foreignKey({
    name: "companies_initial_admin_employee_fk",
    columns: [table.id, table.initialAdminEmployeeId],
    foreignColumns: [employees.companyId, employees.id],
  }),
]);

// 社員を1人につき1行保存する。
export const employees = pgTable(
  "employees",
  {
    // DBの中で社員を識別するID。PostgreSQLがUUIDを自動発行する。
    id: uuid("id").defaultRandom().primaryKey(),

    // 所属会社の内部ID。companiesに登録済みの会社を指定する。
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),

    // 社員がログイン画面に入力するID。先頭の0も残せるように文字列で持つ。
    employeeCode: text("employee_code").notNull(),

    // 画面に表示する氏名と、招待・パスワード再設定に使うメールアドレス。
    fullName: text("full_name").notNull(),
    email: text("email").notNull(),

    // 初回のパスワード設定が済むまでは空欄にできる。
    passwordHash: text("password_hash"),

    // 会社管理者の権限。指定しなければ false。
    isCompanyAdmin: boolean("is_company_admin").notNull().default(false),

    // 招待メールを送ったときと、本人が初回パスワードを設定したときに記録する。
    invitedAt: timestamp("invited_at", { withTimezone: true }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),

    // 社員を登録したときにPostgreSQLが現在時刻を入れる。
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // 同じ会社内で社員IDが重複しないようにする。他社では同じ社員IDを使える。
    unique().on(table.companyId, table.employeeCode),

    // 会社マスタから「この会社に所属する社員」を2列セットで参照するために使う。
    unique().on(table.companyId, table.id),
  ],
);

// 0021で作成する読み取り専用の窓口。ボードは認証用の列を参照しない。
export const employeeActivation = pgView("employee_activation", {
  companyId: uuid("company_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  isActivated: boolean("is_activated").notNull(),
}).existing();
