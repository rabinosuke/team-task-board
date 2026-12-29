-- 所属の新規作成。加入日時にはDBの既定値を使う。
GRANT INSERT (team_id, company_id, employee_id, role)
ON public.team_memberships TO task_board_api;
--> statement-breakpoint
-- 除外と再加入に必要な列のみ。所属行や履歴は削除しない。
GRANT UPDATE (left_at, joined_at, role)
ON public.team_memberships TO task_board_api;
