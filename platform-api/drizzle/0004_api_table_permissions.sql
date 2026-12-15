-- 旧初期化SQLは共通基盤のログインユーザーに全表の読み書きを直接許可していた。
-- platform_api のメンバー名を使うことで、開発・テストで同じSQLを適用する。
DO $$
DECLARE
  app_user name;
BEGIN
  FOR app_user IN
    SELECT r.rolname FROM pg_auth_members AS m
    JOIN pg_roles AS r ON r.oid = m.member
    WHERE m.roleid = 'platform_api'::regrole AND r.rolcanlogin
  LOOP
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM %I',
      app_user
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE USAGE ON SEQUENCES FROM %I',
      app_user
    );
    EXECUTE format(
      'REVOKE SELECT, INSERT, UPDATE, DELETE ON public.operators, public.companies, public.employees,
       public.employee_sessions, public.teams, public.team_memberships, public.tickets FROM %I',
      app_user
    );
  END LOOP;
END $$;
--> statement-breakpoint
-- ログインとセッション照合に必要な操作だけ許可する。
GRANT SELECT ON public.companies, public.employees TO platform_api;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.employee_sessions TO platform_api;
--> statement-breakpoint
-- 一覧・詳細の取得先をボードAPIに切り替えたら、次の移行でこの読み取りを外す。
GRANT SELECT ON public.teams, public.team_memberships TO platform_api;
--> statement-breakpoint
-- ボードAPIは現在、所属確認とチケットの表示だけを担当する。
GRANT SELECT ON public.teams, public.team_memberships TO task_board_api;
--> statement-breakpoint
-- ボード画面にチケットを表示するため、読み取り権限を付与する。
GRANT SELECT ON public.tickets TO task_board_api;
