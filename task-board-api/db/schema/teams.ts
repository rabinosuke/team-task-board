import { CREATION_MODES, SCOPES } from "@team-task-board/board-contracts/settings";
import { TEAM_ROLES } from "@team-task-board/board-contracts/teams";
import {
  boolean,
  foreignKey,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { companies, employees } from "../../../platform-api/db/schema/accounts";

// チーム作成権限。所属や会社管理者資格と独立し、同じ会社の社員だけに付与する。
export const teamCreationGrants = pgTable(
  "team_creation_grants",
  {
    companyId: uuid("company_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.companyId, table.employeeId] }),
    foreignKey({
      name: "team_creation_grants_company_employee_fk",
      columns: [table.companyId, table.employeeId],
      foreignColumns: [employees.companyId, employees.id],
    }),
  ],
);

// チームでチケットをどう起票できるか。
export const teamCreationMode = pgEnum("team_creation_mode", CREATION_MODES);

// 承認・編集・担当変更などを、誰ができるか。
export const teamPermissionScope = pgEnum("team_permission_scope", SCOPES);

// チームの基本情報と、チームごとの操作ルールを保存する。
export const teams = pgTable(
  "teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    // 所属する会社。会社マスタに登録済みのIDを使う。
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),

    // チーム一覧に表示する名前。
    name: text("name").notNull(),

    // 初期設定では、全メンバーが直接チケットを起票できる。
    creationMode: teamCreationMode("creation_mode")
      .notNull()
      .default("all_direct"),

    // 初期設定では、未割当チケットを自分で引き受けられる。
    selfAssignEnabled: boolean("self_assign_enabled").notNull().default(true),

    // 承認・編集・担当者変更は、それぞれ初期設定でリーダーのみ。
    approvalScope: teamPermissionScope("approval_scope").notNull().default("leaders"),
    editScope: teamPermissionScope("edit_scope").notNull().default("leaders"),
    reassignScope: teamPermissionScope("reassign_scope").notNull().default("leaders"),

    // 操作ルール・個別権限・所属の共通の版。起票による採番とは独立して進める。
    settingsVersion: integer("settings_version").notNull().default(1),

    // このチームで最後に使ったチケット番号。最初は0。
    lastTicketNo: integer("last_ticket_no").notNull().default(0),

    // 作成日時はPostgreSQLが入れる。
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // チーム所属から、会社IDとチームIDをセットで参照するために使う。
    unique().on(table.companyId, table.id),
  ],
);

// 名前は重複できるので、再送時は本人と操作IDから作成済みチームを特定する。
export const teamCreationOps = pgTable("team_creation_ops", {
  companyId: uuid("company_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  operationId: uuid("operation_id").notNull(),
  teamId: uuid("team_id").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [
  primaryKey({ columns: [t.companyId, t.employeeId, t.operationId] }),
  foreignKey({
    name: "team_creation_ops_employee_fk", columns: [t.companyId, t.employeeId],
    foreignColumns: [employees.companyId, employees.id],
  }),
  foreignKey({
    name: "team_creation_ops_team_fk", columns: [t.companyId, t.teamId],
    foreignColumns: [teams.companyId, teams.id],
  }),
]);

// チーム内での社員の役割。
export const teamMembershipRole = pgEnum("team_membership_role", TEAM_ROLES);

// チームと社員の組み合わせを1行ずつ保存する。
export const teamMemberships = pgTable(
  "team_memberships",
  {
    teamId: uuid("team_id").notNull(),
    employeeId: uuid("employee_id").notNull(),

    // チームと社員が同じ会社に所属することを確認するために使う。
    companyId: uuid("company_id").notNull(),

    // 登録時にリーダーかメンバーかを指定する。
    role: teamMembershipRole("role").notNull(),

    // チームに加入した日時。登録時にDBが現在時刻を入れる。
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    // チームを外れた日時。空欄なら現在も所属している。
    leftAt: timestamp("left_at", { withTimezone: true }),
  },
  (table) => [
    // 同じ社員が同じチームに二重登録されるのを防ぐ。
    primaryKey({ columns: [table.teamId, table.employeeId] }),

    // 指定した会社のチームであることを確認する。
    foreignKey({
      name: "team_memberships_company_team_fk",
      columns: [table.companyId, table.teamId],
      foreignColumns: [teams.companyId, teams.id],
    }),

    // 同じ会社に所属する社員であることを確認する。
    foreignKey({
      name: "team_memberships_company_employee_fk",
      columns: [table.companyId, table.employeeId],
      foreignColumns: [employees.companyId, employees.id],
    }),
  ],
);
