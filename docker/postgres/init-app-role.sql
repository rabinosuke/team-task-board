\set ON_ERROR_STOP on
\getenv app_user POSTGRES_APP_USER
\getenv app_password POSTGRES_APP_PASSWORD
\getenv board_password POSTGRES_BOARD_PASSWORD

-- 新しいDBの初期化時に実行する。既存DBへの導入時もパスワードは変更しない。
-- 環境によって異なる共通基盤のログイン名を、固定の権限名 platform_api に紐付ける。
BEGIN;

SELECT 'CREATE ROLE platform_api NOLOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'platform_api')
\gexec

SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'app_user', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_user')
\gexec

SELECT format('CREATE ROLE task_board_api LOGIN PASSWORD %L', :'board_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'task_board_api')
\gexec

-- 管理者と各APIが同じ権限になってしまう設定は拒否する。
SELECT :'app_user' IN ('', current_user, 'platform_api', 'task_board_api')
    OR current_user IN ('platform_api', 'task_board_api')
    OR EXISTS (
      SELECT 1 FROM pg_roles
      WHERE rolname IN (:'app_user', 'platform_api', 'task_board_api')
        AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls
             OR (rolname = 'platform_api' AND rolcanlogin)
             OR (rolname <> 'platform_api' AND NOT rolcanlogin))
    ) AS invalid_roles
\gset
\if :invalid_roles
  DO $$ BEGIN RAISE EXCEPTION 'Use separate non-admin roles for each API'; END $$;
\endif

GRANT platform_api TO :"app_user" WITH INHERIT TRUE;
GRANT CONNECT ON DATABASE :"DBNAME" TO platform_api, task_board_api;
GRANT USAGE ON SCHEMA public TO platform_api, task_board_api;
-- 各テーブルに対する操作は、テーブル作成後のマイグレーションで許可する。
COMMIT;
