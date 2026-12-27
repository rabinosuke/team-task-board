-- ステータスと完了日時を維持したまま、アーカイブ日時を設定・解除する。
GRANT UPDATE (archived_at)
ON public.tickets TO task_board_api;
