-- 権限の有無だけを管理する。既存のSELECTと管理履歴のINSERTを再利用する。
GRANT INSERT, DELETE ON public.team_creation_grants TO task_board_api;
--> statement-breakpoint
-- 社員表の更新権限や管理者列を渡さず、確定まで操作者の資格を維持する。
CREATE FUNCTION public.lock_company_admin(uuid, uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.employees
    WHERE company_id = $1 AND id = $2 AND is_company_admin
    FOR SHARE
  );
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lock_company_admin(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.lock_company_admin(uuid, uuid) TO task_board_api;
