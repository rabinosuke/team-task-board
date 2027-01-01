import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { closeDb, getDb } from "@team-task-board/db-client";
import { openTestSetupDb } from "@team-task-board/db-client/testing";
import { hashPassword } from "@/lib/auth/password";
import { authenticateEmployee } from "@/platform/auth/authenticate-employee";
import { createEmployeeSession } from "@/platform/auth/create-employee-session";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";
import { companies, employees, operators } from "./schema/accounts";
import { employeeSessions } from "./schema/sessions";

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("API用DBユーザーの権限", () => {
  let setupDb: Awaited<ReturnType<typeof openTestSetupDb>>;

  beforeAll(async () => {
    setupDb = await openTestSetupDb("test_app");
  });

  afterAll(async () => {
    await Promise.all([setupDb?.$client.end(), closeDb()]);
  });

    // 各APIに必要なテーブル操作権限だけが付与されているか確認する。
  test("両APIの読み書きは許可した表と操作に限られる", async () => {

    // PostgreSQLから現在の権限情報を取得する。
    const result = await getDb().$client.query(`
      SELECT u.name, t.relname, action
      FROM pg_class t
      CROSS JOIN (VALUES ('test_app'), ('task_board_api')) AS u(name)
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS action
      WHERE t.relnamespace = 'public'::regnamespace AND t.relkind IN ('r', 'v')
        AND has_table_privilege(u.name, t.oid, action)
    `);

    // 取得した権限情報を配列に変換する。
    const actual = result.rows.map(
      ({ name, relname, action }) => [name, relname, action],
    );

    // 実際の権限と、想定している権限が一致するか確認する。
    expect(actual.sort()).toEqual([

      // 共通基盤APIの権限。
      ["test_app", "employee_auth_tokens", "SELECT"],
      ["test_app", "employee_registration_ops", "SELECT"],
      ["test_app", "employee_registration_ops", "INSERT"],
      ["test_app", "companies", "SELECT"],
      ["test_app", "employees", "SELECT"],
      ["test_app", "employee_sessions", "SELECT"],
      ["test_app", "employee_sessions", "INSERT"],

      // ボードAPIの既存の権限。
      ["task_board_api", "employee_activation", "SELECT"],
      ["task_board_api", "team_creation_grants", "SELECT"],
      ["task_board_api", "team_creation_grants", "INSERT"],
      ["task_board_api", "team_creation_grants", "DELETE"],
      ["task_board_api", "teams", "SELECT"],
      ["task_board_api", "team_memberships", "SELECT"],
      ["task_board_api", "tickets", "SELECT"],

      // 今回追加した起票関連の権限。
      ["task_board_api", "team_member_permissions", "SELECT"],
      ["task_board_api", "team_member_permissions", "INSERT"],
      ["task_board_api", "team_member_permissions", "DELETE"],
      ["task_board_api", "admin_events", "INSERT"],
      ["task_board_api", "tickets", "INSERT"],
      ["task_board_api", "ticket_events", "INSERT"],
      ["task_board_api", "ticket_attachments", "INSERT"],

    ].sort());
  });

  test("管理者資格の確定時の照合を両APIで利用できる", async () => {
    const result = await getDb().$client.query(`
      SELECT name, has_function_privilege(name, 'public.lock_company_admin(uuid,uuid)', 'EXECUTE') AS allowed
      FROM (VALUES ('test_app'), ('task_board_api')) AS roles(name)
      ORDER BY name
    `);
    expect(result.rows).toEqual([
      { name: "task_board_api", allowed: true },
      { name: "test_app", allowed: true },
    ]);
  });

  test("社員登録・招待で更新できるのは必要な社員列と履歴への追記だけ", async () => {
    const result = await getDb().$client.query(`
      SELECT relname, attname, action FROM pg_class t
      JOIN pg_attribute a ON t.oid = a.attrelid
      CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'REFERENCES']) AS action
      WHERE t.relnamespace = 'public'::regnamespace AND t.relname IN ('employees','admin_events')
        AND attnum > 0 AND NOT attisdropped AND has_column_privilege(current_user, t.oid, attnum, action)
      ORDER BY relname, attname
    `);
    expect(result.rows).toEqual([
      ...["actor_employee_id", "after_values", "company_id", "event_type", "occurred_at", "target_employee_id"]
        .map(attname => ({ relname: "admin_events", attname, action: "INSERT" })),
      { relname: "employees", attname: "activated_at", action: "UPDATE" },
      ...["company_id", "email", "employee_code", "full_name"]
        .map(attname => ({ relname: "employees", attname, action: "INSERT" })),
      ...["invited_at", "password_hash"].map(attname => ({ relname: "employees", attname, action: "UPDATE" })),
    ]);
  });

  test("再設定の操作記録は共通基盤が照合と追記に使う列だけ許可する", async () => {
    const result = await getDb().$client.query(`
      SELECT role, action, attname FROM pg_attribute
      CROSS JOIN unnest(ARRAY['INSERT', 'SELECT', 'UPDATE', 'REFERENCES']) AS action
      CROSS JOIN unnest(ARRAY['test_app', 'task_board_api']) AS role
      WHERE attrelid = 'public.password_reset_ops'::regclass AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege(role, attrelid, attnum, action)
      ORDER BY role, action, attname
    `);
    expect(result.rows).toEqual(["INSERT", "SELECT"].flatMap(action =>
      ["employee_id", "operation_hash", "operation_id"].map(attname => ({ role: "test_app", action, attname }))));
  });

  test("社員セッションは共通基盤だけが失効日時を更新できる", async () => {
    const result = await getDb().$client.query(`
      SELECT role, attname FROM pg_attribute
      CROSS JOIN unnest(ARRAY['test_app', 'task_board_api']) AS role
      WHERE attrelid = 'public.employee_sessions'::regclass AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege(role, attrelid, attnum, 'UPDATE')
    `);
    expect(result.rows).toEqual([{ role: "test_app", attname: "revoked_at" }]);
  });

  test("招待・再設定トークンは共通基盤のみ参照でき、用途やハッシュを差し替えられない", async () => {
    const result = await getDb().$client.query(`
      SELECT role, attname, action FROM pg_attribute
      CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'REFERENCES', 'SELECT']) AS action
      CROSS JOIN unnest(ARRAY['test_app', 'task_board_api']) AS role
      WHERE attrelid = 'public.employee_auth_tokens'::regclass AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege(role, attrelid, attnum, action)
      ORDER BY role, action, attname
    `);
    const insert = ["created_at", "employee_id", "expires_at", "purpose", "token_hash"];
    const update = ["revoked_at", "used_at"];
    const allowed = { INSERT: insert, SELECT: [...insert, ...update, "id"].sort(), UPDATE: update };
    expect(result.rows).toEqual(Object.entries(allowed).flatMap(([action, columns]) =>
      columns.map(attname => ({ role: "test_app", attname, action }))));
  });

  test("所属の新規作成・除外・再加入に必要な列だけ書き込める", async () => {
    const result = await getDb().$client.query(`
      SELECT attname, action FROM pg_attribute
      CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE']) AS action
      WHERE attrelid = 'public.team_memberships'::regclass AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege('task_board_api', attrelid, attnum, action)
      ORDER BY action, attname
    `);
    expect(result.rows).toEqual([
      ...["company_id", "employee_id", "role", "team_id"].map(attname => ({ attname, action: "INSERT" })),
      ...["joined_at", "left_at", "role"].map(attname => ({ attname, action: "UPDATE" })),
    ]);
  });

  // 添付資料の読み取り権限を確認する。
  test("ボードAPIは添付の有無・一覧・ダウンロードに必要な列だけを読める", async () => {

    // ボードAPIがSELECTできるカラム名を取得する。
    const result = await getDb().$client.query(`
      SELECT attname
      FROM pg_attribute
      WHERE attrelid = 'public.ticket_attachments'::regclass
        AND attnum > 0
        AND NOT attisdropped
        AND has_column_privilege(
          'task_board_api',
          attrelid,
          attnum,
          'SELECT'
        )
      ORDER BY attname
    `);

    // ファイルは常にダウンロードとして返すので、media_type の参照は不要。
    expect(result.rows).toEqual([
      { attname: "deleted_at" },
      { attname: "file_name" },
      { attname: "id" },
      { attname: "size_bytes" },
      { attname: "storage_key" },
      { attname: "ticket_id" },
      { attname: "uploaded_at" },
      { attname: "uploaded_by_employee_id" },
    ]);
  });

  test("ボードAPIは添付の削除日時だけを更新でき、行を削除できない", async () => {
    const result = await getDb().$client.query(`
      SELECT attname, has_table_privilege('task_board_api', attrelid, 'DELETE') AS can_delete
      FROM pg_attribute
      WHERE attrelid = 'public.ticket_attachments'::regclass
        AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege('task_board_api', attrelid, attnum, 'UPDATE')
    `);
    expect(result.rows).toEqual([{ attname: "deleted_at", can_delete: false }]);
  });

  test("ボードAPIは申請履歴の理由と変更前後の値、再送判定を含む10列を読める", async () => {
    const result = await getDb().$client.query(`
      SELECT attname
      FROM pg_attribute
      WHERE attrelid = 'public.ticket_events'::regclass
        AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege('task_board_api', attrelid, attnum, 'SELECT')
      ORDER BY attname
    `);

    expect(result.rows.map((row) => row.attname)).toEqual([
      "actor_employee_id", "after_values", "before_values", "event_type", "id", "occurred_at", "operation_hash", "operation_id", "reason", "ticket_id",
    ]);
  });

  test("ボードAPIで更新できるチケットの列は申請状態・担当者・タイトル・説明・期限・作業フェーズ・完了日時・アーカイブ日時・更新日時だけ", async () => {
    const result = await getDb().$client.query(`
      SELECT attname
      FROM pg_attribute
      WHERE attrelid = 'public.tickets'::regclass
        AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege('task_board_api', attrelid, attnum, 'UPDATE')
      ORDER BY attname
    `);
    expect(result.rows.map((row) => row.attname)).toEqual([
      "approval_status", "archived_at", "assignee_employee_id", "completed_at", "description", "due_on",
      "title", "updated_at", "work_status",
    ]);
  });

  test("チーム作成はボードAPIだけが権限を確保し、会社・名前と操作の照合列だけを登録できる", async () => {
    const { rows } = await getDb().$client.query(`
      SELECT role, relname, action, array_agg(attname::text ORDER BY attname) AS cols
      FROM pg_attribute JOIN pg_class ON attrelid = oid
      CROSS JOIN unnest(ARRAY['test_app', 'task_board_api']) AS role
      CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) AS action
      WHERE attnum > 0 AND NOT attisdropped
        AND (attrelid = 'public.team_creation_ops'::regclass OR
          (attrelid = 'public.teams'::regclass AND action = 'INSERT'))
        AND has_column_privilege(role, attrelid, attnum, action)
      GROUP BY role, relname, action ORDER BY relname, action
    `);
    const cols = ["company_id", "employee_id", "operation_id", "team_id"];
    expect(rows).toEqual([
      ...["INSERT", "SELECT"].map(action => ({ role: "task_board_api", relname: "team_creation_ops", action, cols })),
      { role: "task_board_api", relname: "teams", action: "INSERT", cols: ["company_id", "name"] },
    ]);
    const locks = await getDb().$client.query(`
      SELECT role FROM unnest(ARRAY['test_app', 'task_board_api']) AS role
      WHERE has_function_privilege(role, 'public.lock_team_creation_grant(uuid,uuid)', 'EXECUTE')
    `);
    expect(locks.rows).toEqual([{ role: "task_board_api" }]);
  });

  // チームテーブルの更新権限を確認する。
  test("ボードAPIで更新できるチームの列は採番・設定・設定の版だけ", async () => {

    // 更新権限が付与されているカラムを取得する。
    const result = await getDb().$client.query(`
      SELECT attname
      FROM pg_attribute
      WHERE attrelid = 'public.teams'::regclass
        AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege(
          'task_board_api',
          attrelid,
          attnum,
          'UPDATE'
        )
    `);

    expect(result.rows.map(row => row.attname).sort()).toEqual([
      "approval_scope", "creation_mode", "edit_scope", "last_ticket_no", "reassign_scope",
      "self_assign_enabled", "settings_version",
    ]);
  });

  // 共通基盤APIからボード関連の情報を取得できないことを確認する。
  test("共通基盤はボードのテーブルを列単位でも読み取れない", async () => {

    const result = await getDb().$client.query(`
      SELECT t.relname
      FROM pg_class t
      WHERE t.relnamespace = 'public'::regnamespace
        AND t.relname IN (
          'teams',
          'team_memberships',
          'admin_events',
          'team_creation_grants',
          'team_creation_ops',
          'board_preferences',
          'team_member_permissions',
          'tickets',
          'ticket_events',
          'ticket_attachments'
        )
        AND has_any_column_privilege(current_user, t.oid, 'SELECT')
    `);

    // 読み取れるテーブルが0件であることを確認する。
    expect(result.rows).toEqual([]);
  });

  test("並び順はボードAPIだけが読み書きし、所属のキーや他の列は更新できない", async () => {
    const result = await getDb().$client.query(`
      SELECT role, action, array_agg(attname::text ORDER BY attname) AS cols
      FROM pg_attribute
      CROSS JOIN unnest(ARRAY['test_app', 'task_board_api']) AS role
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) AS action
      WHERE attrelid = 'public.board_preferences'::regclass AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege(role, attrelid, attnum, action)
      GROUP BY role, action ORDER BY role, action
    `);
    expect(result.rows).toEqual([
      { role: "task_board_api", action: "INSERT", cols: ["employee_id", "sort_order", "team_id", "updated_at"] },
      { role: "task_board_api", action: "SELECT", cols: ["employee_id", "sort_order", "team_id"] },
      { role: "task_board_api", action: "UPDATE", cols: ["sort_order", "updated_at"] },
    ]);
  });

  test("利用開始のビューは社員ID・会社IDと判定結果しか公開しない", async () => {
    const result = await getDb().$client.query(`
      SELECT attname FROM pg_attribute
      WHERE attrelid = 'public.employee_activation'::regclass AND attnum > 0 AND NOT attisdropped
      ORDER BY attname
    `);
    expect(result.rows.map(row => row.attname)).toEqual(["company_id", "employee_id", "is_activated"]);
  });

  test("ボードAPIは社員マスタのID・会社ID・氏名だけを読み取れる", async () => {
    // 表単位の検査では列ごとの許可が分からないため、全列の実効権限も確認する。
    // 他の列の読み取りや、どの列への書き込みが追加されても検出する。
    const result = await getDb().$client.query(`
      SELECT a.attname, action
      FROM pg_attribute a
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) AS action
      WHERE a.attrelid = 'public.employees'::regclass
        AND a.attnum > 0 AND NOT a.attisdropped
        AND has_column_privilege('task_board_api', a.attrelid, a.attnum, action)
      ORDER BY a.attname, action
    `);
    expect(result.rows).toEqual([
      { attname: "company_id", action: "SELECT" },
      { attname: "full_name", action: "SELECT" },
      { attname: "id", action: "SELECT" },
    ]);
  });

  test("共通基盤の権限で社員ログイン・セッション作成・照合ができる", async () => {
    const operatorId = randomUUID();
    const companyId = randomUUID();
    const employeeId = randomUUID();
    const password = randomUUID();
    const passwordHash = await hashPassword(password);

    await setupDb.transaction(async (tx) => {
      await tx.insert(operators).values({
        id: operatorId, email: `${operatorId}@example.com`, passwordHash: "unused",
      });
      await tx.insert(companies).values({
        id: companyId, companyCode: companyId, name: "権限テスト", createdByOperatorId: operatorId,
      });
      await tx.insert(employees).values({
        id: employeeId, companyId, employeeCode: "A", fullName: "テスト社員",
        email: `${employeeId}@example.com`, passwordHash, activatedAt: new Date(),
      });
    });

    try {
      expect((await authenticateEmployee(companyId, "A", password))?.employeeId).toBe(employeeId);
      const { token } = await createEmployeeSession(employeeId);
      expect(await findActiveEmployeeSession(token)).toEqual({
        employeeId, companyId, isCompanyAdmin: false,
      });
    } finally {
      await setupDb.transaction(async (tx) => {
        await tx.delete(employeeSessions).where(eq(employeeSessions.employeeId, employeeId));
        await tx.delete(employees).where(eq(employees.id, employeeId));
        await tx.delete(companies).where(eq(companies.id, companyId));
        await tx.delete(operators).where(eq(operators.id, operatorId));
      });
    }
  });
});
