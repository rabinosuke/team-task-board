CREATE TABLE "team_creation_ops" (
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_creation_ops_company_id_employee_id_operation_id_pk" PRIMARY KEY("company_id","employee_id","operation_id"),
	CONSTRAINT "team_creation_ops_team_id_unique" UNIQUE("team_id")
);
--> statement-breakpoint
ALTER TABLE "team_creation_ops" ADD CONSTRAINT "team_creation_ops_employee_fk" FOREIGN KEY ("company_id","employee_id") REFERENCES "public"."employees"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "team_creation_ops" ADD CONSTRAINT "team_creation_ops_team_fk" FOREIGN KEY ("company_id","team_id") REFERENCES "public"."teams"("company_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- ID・採番・設定と操作記録の日時はDBの初期値を使う。
GRANT INSERT (company_id, name) ON public.teams TO task_board_api;
--> statement-breakpoint
GRANT SELECT (company_id, employee_id, operation_id, team_id),
  INSERT (company_id, employee_id, operation_id, team_id)
ON public.team_creation_ops TO task_board_api;
--> statement-breakpoint
-- 権限行の書き換えを許可せず、同じ作成者の保存と権限解除の順序を確定する。
CREATE FUNCTION public.lock_team_creation_grant(uuid, uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.team_creation_grants AS g
    JOIN public.employee_activation AS a USING (company_id, employee_id)
    WHERE g.company_id = $1 AND g.employee_id = $2 AND a.is_activated
    FOR UPDATE OF g
  );
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lock_team_creation_grant(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.lock_team_creation_grant(uuid, uuid) TO task_board_api;
