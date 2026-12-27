-- 起票申請の状態を更新する。作業フェーズ・担当者は既存の権限を使う。
GRANT UPDATE (approval_status) ON public.tickets TO task_board_api;

--> statement-breakpoint

-- 申請者と現在の承認権限者に、差し戻し・却下の理由を表示する。
GRANT SELECT (reason) ON public.ticket_events TO task_board_api;
