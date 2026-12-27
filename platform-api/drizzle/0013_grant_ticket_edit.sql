-- 更新日時は0012で許可済み。編集できる本文の3列だけを追加する。
GRANT UPDATE (title, description, due_on)
ON public.tickets TO task_board_api;
