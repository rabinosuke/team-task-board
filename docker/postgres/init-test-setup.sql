\set ON_ERROR_STOP on
\getenv setup_password TEST_SETUP_PASSWORD

-- test-db にだけマウントする。検索用のAPIにはテストデータの登録・削除を許可しない。
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'task_board_test' OR current_user <> 'test_admin' THEN
    RAISE EXCEPTION 'Test fixtures require test_admin on task_board_test';
  END IF;
END $$;

SELECT format('CREATE ROLE test_setup LOGIN PASSWORD %L', :'setup_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'test_setup')
\gexec

GRANT CONNECT ON DATABASE :"DBNAME" TO test_setup;
GRANT USAGE ON SCHEMA public TO test_setup;
-- 既存のテストDBと、起動直後でまだテーブルがないテストDBの両方に対応する。
GRANT SELECT, INSERT, DELETE ON ALL TABLES IN SCHEMA public TO test_setup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, DELETE ON TABLES TO test_setup;
COMMIT;
