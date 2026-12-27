-- 担当変更時に書き換える2列。作業フェーズと完了日時は変更しない。
GRANT UPDATE (assignee_employee_id, updated_at)
ON public.tickets TO task_board_api;
--> statement-breakpoint
-- 担当変更の履歴から変更前後の担当者だけを取り出す。差し戻し理由は対象外。
GRANT SELECT (before_values, after_values)
ON public.ticket_events TO task_board_api;
