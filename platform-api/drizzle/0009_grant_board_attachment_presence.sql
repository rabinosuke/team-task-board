-- Custom SQL migration file, put your code below! --
-- カードのクリップ表示に必要な2列だけ
-- ボードAPIに読み取りを許可する。
GRANT SELECT (ticket_id, deleted_at)
ON public.ticket_attachments
TO task_board_api;