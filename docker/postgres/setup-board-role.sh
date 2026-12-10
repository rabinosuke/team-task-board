#!/bin/sh
set -eu

: "${POSTGRES_BOARD_PASSWORD:?POSTGRES_BOARD_PASSWORD is required}"
if [ "$POSTGRES_USER" = task_board_api ] || [ "$POSTGRES_APP_USER" = task_board_api ]; then
  echo "task_board_api must be distinct from the admin and platform roles." >&2
  exit 1
fi

# アプリの起動時ではなく、マイグレーション後に管理者として一度実行する。
export PGPASSWORD="$POSTGRES_PASSWORD"
exec psql -X -v ON_ERROR_STOP=1 -h "${PGHOST:-db}" -U "$POSTGRES_USER" -d "$POSTGRES_DB" <<'SQL'
\getenv board_password POSTGRES_BOARD_PASSWORD
BEGIN;
SELECT format('CREATE ROLE task_board_api LOGIN PASSWORD %L', :'board_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'task_board_api')
\gexec
GRANT CONNECT ON DATABASE :"DBNAME" TO task_board_api;
GRANT USAGE ON SCHEMA public TO task_board_api;
GRANT SELECT ON public.teams, public.team_memberships TO task_board_api;
COMMIT;
SQL
