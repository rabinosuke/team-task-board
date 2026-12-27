-- チケット詳細で使う履歴の識別子・対象チケット・操作者・操作種別・日時だけを参照する。
-- 差し戻し理由や修正前後の値は参照しない。
GRANT SELECT (id, ticket_id, actor_employee_id, event_type, occurred_at)
ON public.ticket_events
TO task_board_api;
