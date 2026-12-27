-- 0009の ticket_id・deleted_at に、詳細一覧とダウンロードで必要な列を追加する。
-- storage_key はファイル取得時だけ使い、画面には返さない。
GRANT SELECT (id, file_name, size_bytes, uploaded_by_employee_id, uploaded_at, storage_key)
ON public.ticket_attachments
TO task_board_api;
