-- 削除した添付は削除日時で判定する。ファイル情報や保存先は書き換えない。
GRANT UPDATE (deleted_at)
ON public.ticket_attachments TO task_board_api;
