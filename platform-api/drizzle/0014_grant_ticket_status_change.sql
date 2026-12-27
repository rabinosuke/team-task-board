-- 更新日時は0012で許可済み。完了日時は作業フェーズと同じ更新で設定・解除する。
GRANT UPDATE (work_status, completed_at)
ON public.tickets TO task_board_api;
