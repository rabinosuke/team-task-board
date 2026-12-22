-- コピー後に権限が変更された場合も、差分を残したまま旧列を削除しない。
-- 照合から旧列の削除まで、両テーブルへの書き込みを待たせる。
LOCK TABLE public.employees, public.team_creation_grants IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM (SELECT company_id, id FROM public.employees WHERE can_create_team) AS old_grant
    FULL JOIN public.team_creation_grants AS g
      ON g.company_id = old_grant.company_id AND g.employee_id = old_grant.id
    WHERE old_grant.id IS NULL OR g.employee_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Team creation grants differ from employees.can_create_team';
  END IF;
END $$;
--> statement-breakpoint
-- チーム一覧・詳細の取得をボードAPIへ移したため、共通基盤の読み取り権限を外す。
REVOKE SELECT ON public.teams, public.team_memberships FROM platform_api;
--> statement-breakpoint
ALTER TABLE public.employees DROP COLUMN "can_create_team";
