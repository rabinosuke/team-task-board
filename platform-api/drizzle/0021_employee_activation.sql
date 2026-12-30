-- 社員ログインと同じ利用開始条件を使い、認証情報や開始日時は公開しない。
CREATE VIEW public.employee_activation AS
SELECT company_id, id AS employee_id,
       (activated_at IS NOT NULL AND NULLIF(password_hash, '') IS NOT NULL) AS is_activated
FROM public.employees;
--> statement-breakpoint
GRANT SELECT ON public.employee_activation TO task_board_api;
